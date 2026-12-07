---
summary: Git graph and environment tools
scope:
  - .ai/git-extensions.md
  - src/components/GitGraphView*.tsx
  - src/components/GitRepositoryDialog*.tsx
  - src/components/GitGraphFiles*.tsx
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
  - src/lib/gitCredentialDiscovery.json
  - src-tauri/src/commands/git_graph*.rs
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

Workflow: [git-ui.md](./git-ui.md); mutations: [git.md](./git.md). SourceTree is visual reference only; no data/config import.

## Graph and lifetime

Activity-bar Source Control opens or activates the active project's graph tab. The graph is a standalone page:
opening or activating it collapses editor panes, and split commands/tab dragging cannot place it beside an
editor. Project activates the most recently opened ordinary file tab for the active project; diff/comparison
tabs are skipped. The Source Control sidebar header intentionally has no graph shortcut; the graph opens
from the activity bar, status bar, Git menu and blame jumps.

GitGraphView is a lazy project-deduplicated tab without EditorState or preload. Search matches message/SHA/tag/author/email. Filters: all/current/selected branch, order, remotes, tags. Shared system settings default to all/newest/remotes shown/tags shown; changing all/current, order, remote or tag filters persists across projects and windows. Selected branch stays project-local. Hidden remotes exclude remote-only history; hiding tags keeps tag search. Refs/HEAD guard snapshots; excess refs never block queries.

Columns resize adjacent widths; panes use bounded ratios. Project/window navigation retains sizes; double-click resets. Files: name-sorted list or folders from resident pages, virtual rows. Double-click a listed file to open it in the editor; the context menu can reveal it in the file manager or copy relative/absolute paths. Open/reveal stay disabled when the path is missing from the current worktree; path copies remain available. Today/yesterday follow local dates; hover gives full time. Detail SHA highlights eight characters; only selected author loads a 40px Gravatar via normalized-email SHA-256, initials fallback.

Reference badge order is current HEAD/current branch > other local branch > remote HEAD > remote branch > tag. Remote HEAD has its own accent style, distinct from other remote branches. Local tracking refs show both ahead and behind counts. The commit message takes the natural remaining width; badges use their content width and collapse by measured row width and reference priority before local names truncate. Keep local branch colors unchanged; remote branches use a distinct success accent and tags use a vivid warning border with muted text. Inline overflow hides tags first, then remote branches; local branch refs remain visible unless the badge count limit itself is reached. Tag and branch `+N` indicators stay separate and each opens only its own hidden names as wrapped lines on hover and focus. Toolbar controls locate the current branch in history and return the graph to the top.

Status-bar local branches keep their direct checkout behavior. A remote branch single-click opens/locates its commit in Git Graph without closing the picker; double-click confirms before checkout. Tag names work the same way in the Tags dialog: single-click locates the tagged commit and enables tag badges, while double-click confirms checkout. Navigation preserves unrelated filters and sort order. Full-SHA navigation adds that commit as a query root so current/branch scopes and tag-only commits can still be located. Changing remote/tag visibility retains the selected commit or HEAD through query refresh. Detached HEAD has no filter-row return button; Reset returns to the saved branch or Git's previous local checkout when no branch was saved in the current window.

`gitUiLimits.json` owns normal/light caps: three pages, 200/100 commits, 5000/2000 refs with byte caps, 1MB/512KB output, four inline badges. Extra refs virtualize. Native streams NUL; ascending counts then reads a window. Metadata excludes commits; file offsets stay absolute. Selection owns one diff/blame. Graph tips omit incoming lines; roots omit outgoing lines. Working node shares HEAD's SVG lane; paged boundaries preserve continuation.

Eight window/root/request jobs bound reads and reap groups/readers. Teardown/hiding/reclaim cancel/drop reads; focus reloads. Worktree `revisions` refresh working files and diffs; a separate history revision (`.git`, HEAD, branch or tracking changes) reloads commit pages. Background page reloads keep rendered rows and scroll instead of clearing first; an open diff tab is not required. Only open-project navigation survives; no history cache/index.

## History and recovery

Click reads; double-click confirms local-branch checkout at that SHA (current preferred, otherwise selectable), or detached HEAD if none. Revalidate targets. Menu: merge/branch, full-info/message/SHA copies. Mutations use full SHA/fresh HEAD and serialize with index work; worktree locks preserve buffers/undo. Tag/soft/mixed reset allow dirty worktrees. Hard reset confirms tracked loss. Reset/rebase keep a Git recovery ref; failure refreshes conflicts/paused state.

Interactive previews allow dirty worktrees; execution preflights. Original SHA/parents validate plans. Dedicated row checkboxes select commits; Ctrl/Command toggles and Shift ranges also work. Squashing a contiguous linear selection keeps its first commit and squashes the remaining selected commits into it. Moves stay in linear segments; helper checks actual merge-control segments. Todo subjects stay Git-generated. Rebase-merges preserves structure; merge entries allow edit/reword. Invalid moves fail. Reword loads bounded complete bodies/footers; squash keeps Git's combined message. Continue reuses editor; finish/abort removes plan/marker. Escape closes message editor first. Rebase column headings stay on one line.

Toolbar/actions/tags/stash previews and repository boundaries: [Git tools](./git-tools.md). Git Graph More contains remote/settings/folder/terminal actions and pins the GitGT full-client link below them; the destructive return action is available only from the toolbar Reset button.
Push selects remote/branches/destinations/tracking/tags/leased force; drafts seed with the resolved remote,
and switching remote keeps selections plus edited destinations/tracking while untouched rows recompute.
Branch has create/delete tabs without specified-commit controls. Snapshot reads bound refs; lists virtualize. Batch deletion preflights all refs
and reports partial completion. Push pins sources and updates selected refs atomically. Remote/settings live in More. More opens real gitdir and native terminal (Windows prefers Git Bash). Its final section links to the full GitGT client. Git settings include an About tab describing Tide's streamlined Git tools and linking to the same HTTPS destination through the trusted browser opener. Toolbar Reset aborts an active Git operation, discards staged and tracked worktree changes after confirmation, and returns to the operation's original branch, a valid saved branch, the current branch or Git's previous local checkout in that order; a stale saved branch is skipped. It fingerprints the confirmed state and protects untracked collisions. Rebase uses original head-name; Git abort failure stops recovery. Otherwise graph retains pre-action branch.

## Lines and blame

Ctrl/Command toggle changed rows; Shift ranges skip unchanged rows and allow additive selection. Split/unified share selection and the shared diff tints (`bg-diff-add` / `bg-diff-del`), so previews match the DiffView pane. Worktree stage/discard; index unstage/discard. Rust re-reads patches; rejects stale/binary/truncated/conflict/symlink targets. Discard confirms. Index/worktree preflight separately; staged discard preserves unrelated unstaged edits, rejects overlap and rolls back index if worktree apply fails. Split/unified and blame pin their line-number/prefix column on the inline axis; horizontal overflow moves only code, and blame pins identity with the number so the two cannot slide over each other.

Blame virtualizes editor-font text separately from UI metadata. Unborn/untracked rows are uncommitted; deleted historical files use parent. Attribution jumps to graph. 160px identity cells ellipsize; hover shows identity/SHA/subject.

## Controls and global environment

Picker/ContextMenu, SettingsControls and staging Checkbox are shared. Selected menus use solid accent; long lists virtualize. Menus remain in modal scope; Escape closes them first/restores focus. Capture-phase outside clicks dismiss even inside modals that stop bubbling; triggers toggle their own menu. A menu footer stays below the scrollable item list. Settings: viewport-clamped 760×680, stable tabs/scrolling. Global config writes changed keys only; preserves unset/includes. System long-path scope is explicit; errors use copyable dialog. Disabling HTTPS/NTFS, shell aliases and plaintext store require consequence confirmation. `gitPreferenceDefaults.json` retains project defaults.

Identity/HTTP accounts/remotes/SSH are separate. Authentication/SSH are global. Helpers own secrets; Tide's bounded independent `git_http_accounts.json` remembers URL/user only. Discovery: bounded standard store files and known/open-project hosts via effective global/system/built-in helpers (including Apple Git's unknown-scope osxkeychain), excluding local/worktree helpers. Non-enumerable helpers need explicit host lookup; never import another app's credentials. `gitCredentialDiscovery.json` owns limits. Saved/missing/unreadable differ; old secrets never refill, draft visibility covers new input. Connection tests use helper-free temporary askpass for drafts and never save. 

SSH paths use global core.sshCommand; quote/validate metadata, preserve other keys. Confirm custom-command replacement; show environment override. Aliases/agent fingerprints are read-only; never read private keys. Global submodule.recurse controls recursive actions; tide.checkSubmodules checks dirty/uninitialized modules before commit and sets push.recurseSubmodules=check for normal/force push. Explicit project overrides follow Git.

Git menu before Help targets focused window; continue/skip/abort/conflicts follow operation state. It contains graph, network, stash, in-progress operation, conflict and settings actions; diagnostic repair and branch-tip recovery are not menu entries. Lock diagnosis reads known locks; confirmed cleanup re-scans fingerprints, rejects symlinks and protects recent/open locks. Failures use bounded copyable secret-redacted dialog; background fetch stays silent. Guards: [checks.md](./checks.md).
