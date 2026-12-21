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

`git.rs`/store status and mutation queues: [git.md](./git.md). These dialogs reuse DialogControls for modal
chrome and actions, plus ContextMenu, SettingsControls and theme tokens; new dropdowns/checkboxes share
Picker/Checkbox ([git-extensions.md](./git-extensions.md)). Backgrounds stay blocked while destructive calls run. Scope labels
distinguish global preferences, repository remotes and window-only identity. New captions need six locales.
Git settings no longer expose raw global config, Authentication or SSH panels; global and project identity
remain available from the identity section.

## Commit and identity

Amend and skip-checks default off and reset after success. Ordinary commits keep Git defaults; amend and
history integration actions suppress all hooks. Explicit skip-checks enables `--no-verify`, and its label
uses danger color. The active state is carried by commit options and the primary button label; no separate
warning row repeats it. Amend can edit a message without staged files. Hook behavior belongs to
[git.md](./git.md). Identity validation and limits belong to `git_ui.rs`; overrides use child
arguments/environment, never config rewrites.

Temporary identity lives only in the window's Git store and applies to its active project. Switching projects
clears it; window close/restart discards it. It never enters settings export or cross-window broadcasts. Default
identity reads Git's effective repository configuration, including inherited and conditional values. Project
identity is saved in that repository; global identity is saved in global Git config. Source Control omits a
separate view-title row so its branch controls start at the top of the sidebar; the branch-row more-actions
menu carries commit identity (the effective name without email, marked when temporary, opening the identity
dialog), Open remote repository and Git settings.

Commit history mounts only while open, queries once per opening and releases on dismissal. It shows unique recent
project messages, persisted as one atomic compact snapshot. `commitMessageLimits.json` owns recent-count and
read/byte limits. The retired `commitMessageTemplates` key is discarded during migration and omitted from
exports. Clearing input never mutates history, and history-write failures report separately from a successful
commit.

## Agent and pull summaries

- Source Control offers staged drafting and review when Agent is enabled and no operation or conflicts
  exist. Generate sits before history; Review sits on the Staged header. One pending ticket prevents
  overlap and invalidates stale work. Drain the index queue. Read cached diffs with external diff and
  text conversion disabled; reject incomplete input. Only generation sends recent subjects. Apply after a
  fresh HEAD/diff fingerprint matches and a nonempty replacement is confirmed. Never commit.
- Current and branch pulls pin the pre-pull, fetched and resulting revisions. Count incoming commits against
  the fetched tip, and compare workspace files before and after integration. Read the summary after releasing
  editor locks. Preserve the selected branch's Pull trigger even if summary reads fail. A branch without an
  upstream does not count as up to date. Discard stale responses and clear state on root removal.
- Keep only bounded metadata. The details dialog fetches one literal file diff at a time and links to Git
  Graph. AI summarization is opt-in. Send only counts, listed subjects and paths. See [agent.md](./agent.md).

## Branches and network

Targets are full validated refs, never unchecked revision/option strings. Branch-name fields keep the user's
literal text, without browser spelling, autocorrect or capitalization changes. Branch create copies HEAD with
optional checkout. Status-bar checkout stays busy until Git status reports the new branch. Local rename
preserves the worktree; remote rename publishes/deletes atomically with old-ref lease and new-ref absence
checks, then updates tracking. Local delete/force-delete reject the current branch; Git protects branches used
by other worktrees. Optional remote deletion uses a lease and reports partial completion. Force push pins
current HEAD and upstream OIDs and updates only that branch, without tags. The branch-list context menu offers
Pull for tracked local branches; it fetches the configured upstream, fast-forwards the current branch only when
the worktree is clean, updates an unchecked local ref without switching branches, and refuses divergence or a
branch checked out in another worktree.

Merge/rebase preserve dirty buffers, serialize with index actions and refresh conflicts even on failure. Pull
fetches first without blocking editor input, then checks dirty buffers and locks only worktree integration
through EditorHost Compartments. Swaps reapply/release the root lock without resetting undo. Metadata-only
actions refresh branches/status, never reload editors or rebuild the tree. Modal focus blocks background
commands.

## Project preferences and tools

`src/lib/gitPreferenceDefaults.json` is the single default source shared by TypeScript and Rust. Its defaults
apply to every project/platform without an explicit Git override; changing the baseline requires an explicit
developer request. Preserve user choices and never write defaults over saved values. SourceTree and other apps
are design references only: never read, import or synchronize their data or configuration. Git's effective
configuration, including includes, remains authoritative.

`git_config.rs` owns the writable project preference whitelist. Each edit writes only its changed project-local
key; global editing stays separate. Preserve edited identity drafts on cache refresh; settings mutations wait
for index work and exclude background fetch. Git config locks preserve unrelated records. Broadcast changes to
refresh window caches while retaining temporary identity. Background fetch scheduling and limits belong to
GitBackground/`memoryBudget`. Auto-refresh gates only idle/fallback polling; filesystem, save, terminal,
agent-turn and focus events always refresh status.

Remotes are repository-scoped CRUD. Git settings expose supported controls without opening raw config or
`.gitignore` in the editor. Remote browsing converts SSH/SCP to HTTP(S), strips credentials/query fragments and
uses an argument-based OS opener. Folder opening differs from Reveal; native terminals inherit the chosen
directory. `project_tools.rs` intentionally creates a visible Windows console for that action.

## Stash

Stash prompts for a message and offers keep-staged initially off; preserved staged-added tabs stay open. Pop
pages newest-first, applies an immutable SHA and drops only after success; conflicts retain the entry. Apply and
Delete stay in the row context menu. Apply previous stash applies the newest entry without dropping it. The
commit tools menu exposes only Apply previous stash; the graph Stash icon opens the stash browser. App stash
mutations serialize. Clear stash is red and requires explicit confirmation. File-save suspension and refresh
stay in the Git store.

Gate: [checks.md](./checks.md).
