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

## Ownership

FileTree renders rows; workspace/fileIndex own directory data; `folderChain` owns compact chains. Rust
watcher emits `fs:changed`; the frontend coordinates directory, Git and file refresh. `workspaceEntries`
pages root-contained reads for mentions and Git menus, preserves symlink metadata and stops obsolete requests.
Permission failures stay distinct from absence.

## Expansion and rows

- Loaded trees with no visible rows show no empty-folder copy or placeholder space. Unread roots keep the
  reading hint; collapsed roots keep the expand button.
- Locate/open expands through `workspace.revealPath`: page ancestors until the next component is loaded,
  fetch levels in parallel and commit once. The backend page maximum is reserved for reveal; normal scrolling
  keeps the smaller page size. Compact rows represent the deepest directory; invalidate `folderChain` on
  content or shape changes.
- Tree and chain probes share the hidden-file and `.DS_Store` filter. Follow each file once and scroll only
  its directory row. Rust `resolve_dir_chain` and frontend `buildRows` resolve visible rows with local bounds.
- A newly loaded level primes up to `budget.treeChainPrime()` visible folder chains before committing rows:
  project open, restored expansion, manual expansion, Expand all and Load more. Refreshes keep the stale
  snapshot instead of waiting. FileTree builds rows from the live chain cache while idle and freezes the
  settled snapshot only during scroll. Settled chains use a bounded LRU from `memoryBudget`; in-flight
  replacements stay pinned, and a smaller lightweight window may fold unpinned hidden expansion.
- Quick Open and tab double-click request one centred reveal: page to the target, center label and viewport,
  and keep centring through late compaction until settle or user input. Plain reveals scroll only when
  needed. A missing target falls back to the deepest loaded ancestor and reports `io.notFound`.
- Switched file-tab clicks use the same paged reveal but select at one quarter viewport height, preserving
  horizontal scroll. The path breadcrumb expands lazily, follows the same hidden filter and rejects obsolete
  reads. When the focused editor card's top trail folds its middle, the `…` marker reveals the first hidden folder
  through `revealInExplorer`, so it shares the paged expansion, sidebar reveal and centering.
- Project badge/label double-click opens the root. The project row is split along the activity rail's
  hairline, which runs up through it: the badge centers over the rail in line with its icons, and the label
  plus header actions sit in the sidebar column with the label at the tree's first-level inset. Header
  actions keep new file, new folder and open folder; refresh and expand/collapse all live in More. Collapsing
  the sidebar hides the project row, activity rail and sidebar card while the caption-row toggle moves to the
  primary row; selecting Explorer or revealing a file reopens the preserved view and width.
- Symlinks are leaves even for directories. Open/expand rejects them with `fs.symlinkUnsupported`;
  rename/delete/move operate on the link. Tree keys move selection, expand/collapse and rename on Enter;
  Cmd+Enter opens; modifier arrows page the viewport without moving selection. Mod+Down remains Agent
  jump-to-latest when chat owns focus.
- Deleting an entry from the tree has one Delete menu/shortcut action (`Mod+Delete`; macOS treats
  Backspace and forward Delete as the same key) and moves it to the system Trash without confirmation.
  Trash failure reports `fs.trashFailed` and never falls back to recursive removal. A symlinked entry is
  removed as the link itself, not through its target.
- Preserve the settled chain during scrollbar motion and resolve visible chains at idle. Anchor by stable
  root/start-row identity. Only shrinking lists pin to the bottom; growing lists extend downward.
- Row tint spans the scrollable width but stops six pixels before the pane edge. The pane publishes its
  scrollable width in px and every row uses it as a minimum width, so active/hover fill stays covered while
  horizontally scrolled without resolving the boundary from a percentage gap. Directory Git marks stay
  sticky at the visible right edge because any long row widens every row's scrollable minimum width.
- File-tree scrolling uses overlay x/y indicators: the native gutter is hidden, each thumb appears only while
  the user scrolls by wheel or paged keys, both axes share one reveal/fade (about 700ms), and programmatic
  restores/reveals never flash it. Search, Git and Structure keep their resident sidebar scrollbars.
- Only an explicit single-folder or project toggle animates. Virtual rows keep their fixed coordinates while
  FLIP paints transform/opacity; departing rows clone only from the current virtual window. Pointer presses bind
  the row through release. Directories toggle on every accepted click, including quick reversal; files keep
  double-click promotion. Scroll, resize, blank-space press, another toggle, a file or load-more activation,
  data replacement, lightweight mode or reduced motion cancels immediately. Restores, reveals, watcher
  refreshes, chain compaction and Expand/Collapse stay instantaneous.
- Search results and the Structure outline flatten their rows and window large lists with the shared fixed-row
  model; small lists stay fully rendered. Structure keyboard selection computes the row offset, so a selected
  row outside the window scrolls into view (shortcuts keep the same behavior).
- Search always scans the active project. Folder restriction lives in the files-to-include input (VS Code
  style: a `./<folder>` prefix or a bare folder name covers the folder and its contents; globs stay unchanged)
  instead of a scope chip; explorer Search in folder activates that folder's project and fills `./<folder>`
  into the include box. Entries are `;`-separated (commas, newlines and full-width `；` stay accepted);
  explorer Add folder to search appends `./<folder>` to that list instead of clearing it (existing globs kept,
  duplicates skipped), and adding a folder from another project switches projects and starts a fresh list
  because include paths are project-relative.
- Keep recent successful searches in window memory, bounded by `memoryBudget.ts` and filtered by project.
  Restore query, flags and filters together. Only explicit filter bookmarks persist locally, under project
  keys and limits in `projectShortcuts.ts`. Exclude result files by exact path through replacement and
  rescans. Changing conditions or restoring files clears exclusions. Recheck targets after confirmation.
- Folder menus place Open terminal here after Ask Agent, or first when Agent is disabled. Keep the same
  target and symlink guards.
- Favorite-file cards open in the deepest already-open workspace containing the path, otherwise as an
  external file. Search covers name and path, shows absolute paths and copies within the deepest open/recent
  workspace. Reveal accepts only an exact favorite path that still resolves to the same regular file and
  never grants its folder as a workspace.
- Directory drops open a workspace. File drops open only the first file, never its parent; an open project
  keeps its root and other paths use an exact external-file grant. Finder file opens use the same exact-file
  queue as command-line launches; Finder folder opens open a workspace like directory drops.

## Refresh contracts

- Rust owns debounce and batch limits. Refresh fileIndex/workspace, Git ([git.md](./git.md)) and tabs through
  `refreshFromDisk`. Compare metadata before reads and bump matching `diffEpoch` to refresh diffs in place.
  Sync changed `isRepo` back so terminal `git init` is noticed.
- A dirty file/diff whose disk baseline changed is `diskChanged`; pause auto-save and require explicit
  overwrite confirmation. Reload clears the marker. Window focus always refreshes Git; after a background gap
  it also refreshes tabs, tree and file index.
- Suppress pure `.git` batches; mixed worktree paths still refresh. While an index queue is pending, skip only
  the watcher's Git status request. Checkout/create uses a branch transition and grace period. Rescan and
  ignore changes always refresh.
- Git status changes never close a tab; only confirmed disk disappearance does. Preserve loaded pages and
  unreadable caches; remove only confirmed missing subtrees. Directory versions and workspace lifetimes reject
  obsolete refresh, pagination, chain and expand-all results after collapse/reopen or root replacement.
- Worktree `.lock` files are watched; suppression applies only inside Git metadata. Roots are refcounted;
  reaping the last one releases Rust PTYs and watchers.

## Change map

Keep Rust watcher payloads, IPC and batching aligned; checkout/fetch also follows [git.md](./git.md).
Gate: [checks.md](./checks.md).
