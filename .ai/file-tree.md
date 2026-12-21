---
summary: Workspace tree, folder chains and watchers
scope:
  - .ai/file-tree.md
  - src/components/FileTree*.tsx
  - src/lib/fileTreeMotion*.ts
  - src/components/Welcome*.tsx
  - src/components/FavoriteFilesDialog*.tsx
  - src/components/BreadcrumbMenu*.tsx
  - src/components/SearchPanel*.tsx
  - src/store/search*.ts
  - src/lib/projectShortcuts*.ts
  - src/components/StructurePanel*.tsx
  - src/lib/favoriteFiles*.ts
  - src/store/workspace.ts
  - src/store/fileIndex.ts
  - src/lib/workspaceEntries*.ts
  - src/store/folderChain.ts
  - src/store/watcher.ts
  - src/lib/focusRecovery.ts
  - src-tauri/src/commands/fs.rs
  - src-tauri/src/watcher.rs
keywords:
  - tree
  - workspace
  - folder
  - watcher
  - 文件树
  - 目录
  - 监听
---
# File tree and workspace refresh

FileTree renders rows; workspace/fileIndex own data; `folderChain` owns chains. Rust owns watcher caps; the frontend
coordinates refresh. `workspaceEntries` pages root-contained reads, keeps symlink metadata and cancels stale reads.

- Empty loaded trees have no placeholder. Reveal pages ancestors in parallel, commits once and uses compact chains
  for the deepest directory; caches invalidate on content/shape changes and obey `memoryBudget`. Probes share
  hidden-file and `.DS_Store` filtering. Quick Open/tab double-click center one target; ordinary reveal scrolls only
  if needed. Missing targets fall back to the deepest ancestor and report `io.notFound`.
- Symlinks are leaves even for directories. Open/expand rejects them with `fs.symlinkUnsupported`; rename/delete/move
  affect only the link. Delete moves to Trash without confirmation and never falls back to recursive removal; failure
  reports `fs.trashFailed`. Favorites open in the deepest containing workspace or as an exact external file and never
  grant their folder. Directory drops open a workspace; file drops open only the first file, never its parent.
- Search scans the active project. Semicolon-separated includes treat bare/`./folder` entries as folders while globs
  remain unchanged; recents stay in memory and only explicit bookmarks persist. Exclusions invalidate on condition
  changes and recheck after confirmation. Large lists use fixed-row windows; user input, refresh, lightweight mode
  and reduced motion cancel animation immediately.
- Refresh updates fileIndex/workspace, Git ([git.md](./git.md)) and tabs through `refreshFromDisk`, compares metadata
  before reads and advances diff epochs for matched roots. Sync changed `isRepo` so terminal `git init` is visible;
  focus always refreshes Git and a background gap also reconciles tabs/tree/index.
- Suppress pure `.git` batches while mixed paths refresh. Pending index work skips only Git status reads; rescan and
  ignore changes always refresh. Status changes never close tabs; only confirmed disappearance does. Reject stale
  refresh, paging and expand-all with lifetime/version tokens; worktree `.lock` files are watched while only
  Git-internal paths are suppressed. The last root releases PTYs/watchers.
