---
summary: Workspace tree, folder chains and watchers
scope:
  - .ai/file-tree.md
  - src/components/FileTree*.tsx
  - src/components/Welcome*.tsx
  - src/components/FavoriteFilesDialog*.tsx
  - src/components/BreadcrumbMenu*.tsx
  - src/components/SearchPanel*.tsx
  - src/store/search*.ts
  - src/lib/projectShortcuts*.ts
  - src/components/StructurePanel*.tsx
  - src/lib/favoriteFiles*.ts
  - src/store/workspace.ts
  - src/store/fileIndex*.ts
  - src/lib/workspaceEntries*.ts
  - src/store/folderChain*.ts
  - src/store/watcher*.ts
  - src/lib/paths.ts
  - src/lib/focusRecovery.ts
  - src-tauri/src/commands/fs.rs
  - src-tauri/src/commands/search.rs
  - src-tauri/src/watcher.rs
keywords:
  - tree
  - workspace
  - folder
  - watcher
  - search
  - 跨文件搜索
  - 文件树
  - 目录
  - 监听
---
# File tree and workspace refresh

Parent suffixes disambiguate identical names for display only. Actions always use the original path.

Text pages and images reauthorize the window grant per read and reject symlinks. Bound transfers in `commands/fs.rs` (`MAX_IMAGE_BYTES`, `PAGE` plus UTF-8 lookahead). Assign split scalars to their first page.

Directory page zero rescans. Later pages may reuse a bounded, short-lived sorted listing with matching root, relative path and directory mtime (limits in `commands/fs.rs`). Reauthorize and check containment per page. Invalidate on worktree changes, rescan or final root release.

FileTree shares one selected index per row set and selection across commands, keyboard navigation and reveal. The visible range owns the accessible label. Workspace and fileIndex own data. `folderChain` owns chains. Rust owns watcher caps; frontend coordinates refresh. `workspaceEntries` pages root-contained reads, keeps symlink metadata and cancels stale reads.

- Mouse drags must preserve the tree viewport and keyboard focus. Keep native interactions on rename inputs and buttons.
- Loaded empty trees overlay the monochrome Tide mark outside the virtual rows. Reveal pages ancestors in parallel, commits once and uses compact chains for the deepest directory; caches invalidate on content/shape changes under `memoryBudget`, while shared probes filter hidden files/.DS_Store. Missing targets fall back to the deepest ancestor and report `io.notFound`.
- Symlinks are leaves even for directories: open/expand rejects with `fs.symlinkUnsupported`; rename/delete/move touch only the link. Delete uses Trash without confirmation and never falls back to recursive removal; failure reports `fs.trashFailed`. Favorites open in the deepest containing workspace or an exact external file and never grant folders. Directory drops open a workspace; file drops open only the first file, never its parent.
- Search scans the active project. Reject binary prefixes before reading the remainder. Bound previews in `commands/search.rs`. Use UTF-16 positions for previews, references, editor jumps and single replacement. Match per line, preserving BOM and line endings and rejecting lossy rewrites. Replacement text is literal.
- Enter and Search consume queued input once. Cancel superseded panel scans per window and ignore late replies. Reference lookup remains independent. Serialize replacements against current results, recheck exclusions and dirty files after confirmation and never expand approved targets. Rescan after writing only while requested. Semicolon-separated includes treat bare names and `./`-prefixed entries as folders. Globs stay unchanged. Recents are memory-only and only explicit bookmarks persist. Exclusions reset on condition changes. Only current failures offer Retry. Clear errors on query changes, retry or reset.
- Prioritize visible editors and batch background metadata. Reject superseded reads, replaced tabs and newer edits before replacing editor caches. Worktree changes and rescans invalidate affected [Markdown](./markdown.md) images.
- Only explicit content-only batches for known regular files may skip directory refresh. Mixed, ambiguous and lost events retain normal refresh. Refresh updates fileIndex/workspace, Git ([git.md](./git.md)) and tabs via `refreshFromDisk`, compares metadata before reads and advances diff epochs per root. Changed `isRepo` surfaces terminal `git init`; coalesce activation signals per `focusRecovery.ts`. A new blur resets deduplication. Focus refreshes Git and background gaps also reconcile tabs/tree/index.
- Invalidate verification on worktree edits, rescans and ignore changes before transition coalescing.
  Pure Git metadata leaves results intact.
- Suppress pure `.git` batches while mixed paths refresh. Pending index work skips only Git status reads; rescan/ignore changes always refresh. Status changes never close tabs; only confirmed disappearance does. Lifetime/version tokens reject stale refresh/paging/expand-all; worktree `.lock` files are watched while only Git-internal paths are suppressed. The last root releases PTYs/watchers.
- Quick Open receives capped UTF-16-sorted paths. Keep searches stable across index metadata changes and identical path lists. Surface failed builds in Quick Open with per-root retry while keeping cached and open files usable. Ignore late builds after forget. Scan cached directories once per batch and invalidate related chains in one revision, settling canceled waiters.
- Clearing search returns focus to the query. SearchPanel keeps the same keyboard target and scroll offset on unchanged rescans. Large lists use fixed-row windows. Keyboard navigation uses flattened virtual row indices. Left returns from a match to its file. Enter opens a match or toggles a group. Child controls and composition keep their keys.
- Use fileOpen for nested workspace routing. Compare Windows drive and extended prefixes in paths.ts, preserving directory case and native authorization.
