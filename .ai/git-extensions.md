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

Workflow: [git-ui.md](./git-ui.md); mutations: [git.md](./git.md). GitGT is the visual reference for graph
drawing and Git terminology; no data or configuration is imported.

## Graph and lifetime

Clicking activity-bar Source Control opens its panel and activates Git Graph for the active repository; its
keyboard shortcut opens the panel without changing the editor. Ordinary directories retain their
initialization hint. Git Graph is standalone and cannot be split or dragged beside an editor.
[Editor tabs](./editor.md) own layout restoration when leaving the graph.

`GitGraphView` is lazy, project-deduplicated and has no EditorState or preload. Search accepts literal text
(no spelling, autocorrect or capitalization changes), caps input at 512 characters and covers message, SHA,
tag, author and email; nonempty queries debounce for 250ms. Reference navigation uses a separate locate query
and never writes a SHA into search. Search history is not part of Tide: clearing a query locates HEAD, and
double-clicking a filtered result clears the query and locates that commit. Remote and tag filters
default to all and use none/local/all states. Related remotes include upstream refs of local branches; the
branch picker includes local branches and their upstream refs. Remote tags use Tide's local cache. Filters
persist globally; selected branch stays project-local. Hiding tags keeps tag search. Explicit commit, branch
and tag jumps keep the current scope, ref visibility, sort and search when the target and requested ref are
already present. If filtered out, clear search first, then relax only the needed ref visibility and revision
scope; related-remote mode requires the exact requested remote ref at the target SHA. Jump SHAs stay in the
locate query and never replace search text. Row activation in the
status-bar branch picker only searches and switches: click or keyboard selection checks out and closes, with a
confirmation for remote branches. A hover/focus button at the row's right edge opens that branch's commit in
Git Graph and closes the picker.
`gitUiLimits.json` owns page, ref, output and badge caps.

The filter bar follows GitGT: search is bounded to 120–280px, scope to 120–190px, and hovering search reveals
its full query or placeholder. Locate sits before Back to Top; scope and Remote/Tags stay grouped at the right.
Choosing a local or upstream branch in the graph scope picker locates that branch tip; switching to Current,
All or Related locates HEAD. The all-branches dialog focuses search when the list opens and switches on row
click or Enter without a confirmation, including remote branches. Up/Down moves the selection; Right locates
the selected branch and keeps the dialog open, including when a row checkbox has focus. Tide's status-bar
branch picker remains click-to-checkout with a separate graph action; Right locates its selected branch, and
both graph-location actions leave their picker open for manual dismissal. Branch and tag
jumps open Git Graph, locate the referenced commit and enable the needed ref visibility without putting its SHA
in search. An existing query is retained when the commit and reference are visible; a hidden reference expands
only its required visibility mode, and an out-of-scope target widens the revision scope.

Scroll only rerenders when the virtual range changes; cached badge layouts and priority buckets avoid repeat
work. History loads pages in both directions and compensates the scroll position when prepending a page;
Back to Top reloads offset zero instead of scrolling only the resident page, and suppresses oldest-first HEAD
auto-location for that explicit navigation. Jump to Bottom queries and displays the last page of the current
filtered result set, then scrolls to its final row without loading intermediate pages into the view. Commit
selection paints row metadata immediately, reads the body and files concurrently, then starts the diff as soon
as the first file is known.
Filter and sort reloads keep the last bounded page, its date direction and its filtered line style together until
the replacement arrives. Use the [Windows WebView2 check](../docs/windows-responsiveness-check.md); macOS does
not validate it.

Files use resident paged rows. Open or reveal is disabled when the path is absent; path copying remains
available. Reference order is HEAD/current branch, other local branch, remote HEAD, remote branch, tag. The
current branch badge keeps its solid lane color with a theme-adjusted foreground; ahead/behind counts use solid
theme success/warning chips with contrast-adjusted text. Local tracking refs show those counts in both the branch
list and graph. Detached HEAD gets a `HEAD` badge, and tags keep neutral colors. Commits by the effective Git
author identity are highlighted. Single-click locates a commit; double-click confirms checkout. Ref visibility
changes and date-order changes preserve the selected SHA with its viewport offset; when no commit is selected,
the first visible row anchors the reload; a selected commit takes priority over the working-tree row. An
offscreen selection is centered. Pending explicit jumps stay ahead of automatic scope locations and viewport
anchors through rapid scope, filter or sort changes. Current-scope HEAD lookup supports detached HEAD without
widening the revision scope. A fresh oldest-first view locates the active HEAD (or selected branch baseline) instead of opening
at the oldest page. Changes to HEAD, current branch or its upstream counts reload and land on the refreshed
HEAD; worktree-only changes do not move history. If a manual filter excludes its carried SHA, oldest-first
history locates the current HEAD or selected branch tip inside that scope. Manual anchors never widen the
revision set; only an explicit All-scope reference jump may add its target as a temporary revision root.

Graph paths share one SVG coordinate space so adjacent rows join without gaps. The current tip has no incoming
stub unless a working-tree connector or earlier visible track reaches it. A merge reuses an active lane already
pointing to its parent; ended lanes stop at their real commit instead of leaving a duplicate spur. Keep the
working marker in the first row for either date order. Connect it on an unfiltered newest-first first page when
the checked-out baseline is HEAD, even if newer side commits put HEAD beyond the loaded page. Reserve and carry
that active baseline lane through intervening rows until HEAD appears, connecting the working marker to the
first row boundary before continuing on the lane; keep the connector disconnected for
oldest-first, filtered and other-branch views. Draw lane crossings and the HEAD entry as a muted underlay, then
draw colored Git paths above them; the HEAD's outgoing parent paths keep their lane colors. Without that
connector, keep an absent baseline hidden until a visible parent edge reaches it; this prevents a leading
segment above HEAD on partial pages. Reserve a selected-branch or HEAD baseline lane only when its commit is
resident, except for the active working-tree connector. Released lanes compact on that row; the selected branch
baseline stays at lane zero. Located and paged windows carry a bounded SHA/parent lane seed so only paths that
really cross the page boundary get a continuation. At the complete oldest-first boundary (offset zero), drop seed lanes whose
SHA is absent from the loaded history; no older commit can resolve them. `gitUiLimits.json` owns the seed commit
cap; above it, the backend streams history into a compact lane state so deep pages do not fall back to a generic
continuation stub.
Lines and branch badges use ten theme-adjusted graph colors, taking Catppuccin Mocha accents on dark themes
and Latte accents on light themes; filter gaps use dashed paths.

Window/root/request jobs bound reads; teardown, hiding and reclaim cancel them. Worktree `revisions` refresh
files and diffs; history revisions reload commit pages. Background reloads keep rows and scroll.

## History and recovery

Click reads; double-click confirms local-branch checkout, current branch first, otherwise detached HEAD.
Revalidate before mutation. Menus copy merge/branch, full info, message or SHA. Mutations use full SHA and
fresh HEAD, serialize with index work and preserve buffers/undo. Tag, soft and mixed reset allow dirty
worktrees; hard reset confirms tracked loss. Reset and rebase keep Git recovery refs.

Interactive previews allow dirty worktrees; execution preflights them. The plan displays newest-first while
retaining Git's oldest-first replay order. Row clicks, Ctrl/Command toggles and Shift ranges select commits;
double-clicking a commit or squash group edits its message. Squash coalesces a valid contiguous selection with
its newer neighbor into the oldest replay entry, and group edits preserve a portable summary with the
squashed commits' abbreviated SHAs and subjects. Custom squash text is written to Git's `SQUASH_MSG`; changing
an edit action regenerates only untouched automatic summaries. Drop and move operate on whole squash groups;
moves stay within linear segments and merge commits cannot be squashed or dropped. Reset restores the original
plan and focuses the newest commit. An optional reveal nonce anchors a preview opened from a diff tab;
previews without it keep their position. Rebase-merges preserves structure and allows edit/reword. Reword loads
bounded messages; the plan and each message stay within their byte limits before execution. Continue reuses the
editor; finish or abort removes plan/marker state. Hook behavior for history integrations and their
continuation, skip and abort steps is defined in [git.md](./git.md).

Commit-context actions use distinct text tones: Cherry-pick is green; Merge, Rebase and Interactive Rebase are
blue. Edit message controls and reword rows use warning yellow.

Toolbar/tags/stash previews: [git-tools.md](./git-tools.md). Graph More contains remote/settings/
folder/terminal actions, return-to-branch reset and the GitGT link. Reset offers Undo last commit and Reset All.
Push, branch deletion and
batch operations preflight refs and report partial completion. Reset aborts an active operation, discards
staged and tracked worktree changes after confirmation, then returns through the saved recovery order while
protecting untracked collisions.

## Lines and blame

Ctrl/Command toggles changed rows; Shift ranges skip unchanged rows and support additive selection. Split and
unified share selection and diff tints. Worktree operations stage/discard; index operations unstage/discard.
Rust re-reads patches and rejects stale, binary, truncated, conflict or symlink targets. Index and worktree
preflight separately; staged discard preserves unrelated unstaged edits and rolls back the index if apply
fails. Line numbers and blame prefixes pin on the inline axis.

Blame virtualizes text separately from metadata. Unborn/untracked rows are uncommitted; deleted historical
files use the parent. Attribution jumps to the graph; hover shows the author avatar, identity, SHA and subject.
Avatars resolve GitHub noreply ids to `avatars.githubusercontent.com`, otherwise Gravatar's identicon, and fall
back to the author's initial when the image cannot load or hashing is unavailable. Editor scheduling belongs
to [editor.md](./editor.md).

## Controls and global environment

Shared Picker/ContextMenu, SettingsControls, checkboxes. Menus stay in modal scope; Escape closes first.
Global config writes changed keys only and preserves unset values/includes. HTTPS/NTFS, alias and
plaintext-store downgrades require confirmation. `gitPreferenceDefaults.json` retains project defaults.

Identity, HTTP accounts, remotes and SSH are separate; authentication and SSH are global. Helpers own secrets;
Tide's `git_http_accounts.json` stores URL/user only. Discovery reads bounded standard stores and known/open
project hosts, never another app's credentials. Saved, missing and unreadable states differ; old secrets never
refill. Connection tests use helper-free temporary askpass and never save.

SSH uses global `core.sshCommand`; preserve other keys and confirm custom-command replacement. Aliases and
agent fingerprints are read-only; never read private keys. `submodule.recurse` controls recursive actions;
`tide.checkSubmodules` checks dirty/uninitialized modules and sets `push.recurseSubmodules=check`.

The Git menu targets the focused window and exposes graph, network, Sync Tags, Apply previous stash, Undo last
commit, Reset All, Stash browser, operation, conflict, settings and About (opens the full GitGT client). About
follows the Git language. The project-title Git submenu exposes the same Stash and About entries. Lock cleanup
re-scans fingerprints, rejects symlinks and protects recent/open locks. Errors are copyable and secret-redacted;
background fetch stays silent.

User-defined Git Actions use a toolbar icon immediately before Stash. The icon opens a menu; selecting a script
confirms and runs it, while Edit actions opens the editor. The editor's Run task button confirms, saves pending
edits and then runs the selected action. Per-action output settings inherit the global default unless overridden;
toggling back to the global value clears the override. Trigger targets stay visible and editable after disabling a
configured trigger, project choices are searchable, and auto-run stays disabled until its trigger is enabled.
Enabling a trigger does not assume a project selection. The branch field preserves raw separators while focused,
then parses and normalizes the branch list on blur. Manual prompt duration appears beside the auto-run toggle and
is limited to 1–99 seconds by `gitActionLimits.json`, the shared frontend and Rust limit source.
The editor opens Advanced settings for an enabled trigger and starts collapsed otherwise. Each enabled
project/condition/branch combination must be unique; incomplete or duplicate triggers keep Save disabled. The
question icon explains the uniqueness rule and shows the conflict reason, while field validation remains inline.
Trigger validation accepts both current stable project keys and legacy path-key aliases, matching Tide's Rust
storage contract. The trigger prompt arrow stays centered on the Actions icon, including the popup's border
offset and viewport clamping.

The Actions icon stays loading and disabled across manual and trigger-driven runs, whether output is shown or
hidden, until the run and its Git refresh finish. Scripts have a 300-second limit from `gitActionLimits.json`;
timeout kills the process tree, reports a failed run and bounds output-reader cleanup so inherited pipes cannot
hold the UI open. There is no manual stop control. Window close and Tide exit also reap the process tree. Tide
starts with no bundled scripts. Actions, triggers and global/project environment values use Tide-owned files under Tide's app config directory; no
GitGT configuration or environment store is read or written. Project values are keyed by stable local filesystem
identity and override same-named global values. Opening a Git project migrates legacy path-keyed environment and
trigger references; a directory rename on the same filesystem keeps the identity. Portable exports retain the
current path key so same-path imports still resolve. Tide config exports include Actions (including triggers)
and environment values, so exported files may contain secrets. Successful user-initiated Push, Pull and Fetch
operations match enabled triggers against the selected project and branch. Manual prompts are anchored to that
repository's Actions icon and queue behind earlier prompts; they close on timeout or through their Run/Cancel
buttons, not outside clicks or Escape. Automatic triggers wait for Git/index work to finish and run in sequence.
Trigger output dialogs also queue within a bounded limit. Quiet fetches, including background sync, do not fire
triggers; explicit Fetch does. Running requires confirmation unless a matching trigger is configured for
automatic execution, is serialized with Git mutations and streams bounded output. Multiline Windows scripts use
a temporary Tide-named script file that is removed on completion.
