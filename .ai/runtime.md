---
summary: Window shell, lifecycle and memory budget
scope:
  - .ai/runtime.md
  - src/App.tsx
  - src/App.test.tsx
  - src/store/ui.ts
  - src/components/Dialogs.tsx
  - src/components/Dialogs.test.tsx
  - src/components/DialogControls.tsx
  - src/lib/actions.ts
  - src/lib/actions*.test.ts
  - src/lib/ipc.ts
  - src/main.tsx
  - src/lib/contextMenu*.ts
  - src/components/WorkspaceChrome*.tsx
  - src/lib/windowDrag*.ts
  - src/components/ActiveBreadcrumbs*.tsx
  - src/components/Splitter*.tsx
  - src/components/TitleBreadcrumbs*.tsx
  - src/lib/breadcrumbLayout*.ts
  - src-tauri/src/window_cursor.rs
  - src-tauri/Cargo.toml
  - src/lib/memoryBudget.ts
  - src/lib/memoryDisplay*.ts
  - src/lib/displayScale.ts
  - src/lib/commandRegistry.ts
  - src/lib/commandRuntime.ts
  - src/lib/shortcuts*.ts
  - src/lib/shortcutDispatch*.ts
  - src/lib/useShortcut.ts
  - src/components/ShortcutSettings*.tsx
  - src/components/ActivityBar.tsx
  - src/components/ActivityBar.test.tsx
  - src/lib/activityBar.ts
  - src/components/StatusBar.tsx
  - src-tauri/src/commands/runtime.rs
  - src/lib/memory.ts
  - src/components/Welcome*.tsx
  - src/components/FavoriteFilesDialog*.tsx
  - src/store/workspace.ts
  - src/lib/commands.ts
  - src-tauri/src/commands/theme.rs
  - src-tauri/src/main.rs
  - src-tauri/src/state.rs
  - src-tauri/src/toolpath.rs
  - src-tauri/capabilities/**
  - vite.config.ts
  - src-tauri/tauri*.conf.json
keywords:
  - runtime
  - window
  - lifecycle
  - memory
  - shortcut
  - 窗口
  - 生命周期
  - 内存
  - 快捷键
---
# Runtime, windows and lifecycle

## Ownership

App owns hydration and windows; `memoryBudget.ts` owns memory limits. Settings: [settings.md](./settings.md);
themes: [themes.md](./themes.md); updates: [updates.md](./updates.md).

## Windows and startup

- Every Windows window passes one identical `additionalBrowserArgs` string to disable WebView2 render pause and
  timer throttling; the shared data directory rejects mismatches. Dev/debug bundles use
  `tauri.dev.conf.json`; releases use `tauri.conf.json`.
- Welcome orders Open file/folder; recents exclude open roots and are capped by `RECENT_PROJECT_LIMIT`.
  `openWorkspace` owns dirty consent and other-window focus. Favorite files are a global locked session list;
  `favoriteFilesVisible` only hides the status-bar entry. Removal never touches disk. Only a projectless,
  tab-free welcome omits the navigation card. A workspace keeps its activity rail and can collapse the
  sidebar content through `sidebarVisible`; the stored width and selected view survive, and the interactive
  splitter disappears while the normal shell gutter remains. Choosing an activity or using an
  explorer/search/reveal command reopens it.
- Explorer/Search always show; hidden views retain commands. Disabling the current view opens Explorer.
  The Welcome action is a tab shortcut, not a view: it never takes the active-view highlight and opening it
  activates or creates the Welcome tab.
  Toasts cap at three cards; long unbroken paths wrap so a toast never widens the shell, and each card has
  its own close button so one message dismisses without the others.
- Git and Structure UI chunks load only when selected; Git background/menu controllers remain app-level.
  Agent chat UI mounts only for the active chat.
- Git reads cancel by window/repository on release; application shutdown cancels all remaining jobs.
- Mod+Shift+A opens Agent from any surface; Mod+A stays native. History keeps the workspace mounted but inert.
- One window per project; `IS_PRIMARY_WINDOW` persists editor/chat state. Restore the last focused layout;
  blank windows never overwrite it. Focus refreshes Git; after a background gap it reconciles tabs and tree.
- OS file launches use one exact path. A second launch queues it for the focused window; macOS Finder URLs use
  the same queue. The queue deduplicates, caps at 32 paths and clears on close. macOS declares `public.folder` in
  `CFBundleDocumentTypes`, so a folder dropped on the Dock icon (or Open With) also arrives through
  `RunEvent::Opened`. With nothing open yet it is queued to the starting window and opened there as the sole
  window, skipping the saved-project restore; once a project is open it opens or focuses that project's window.
- Status-bar branch/Pull/Fetch/Git Graph follow the active repository and stay available with Source Control
  hidden. Checkout keeps switching state until status refreshes.
- The navigation-card project badge menu groups window controls, a nested Git menu, project actions, Settings
  and About; complete quit confirms, closes windows through the normal flush path, then lets `RunEvent::Exit` reap
  live previews, watchers, Git reads, PTYs and Agent processes. The Git menu includes Sync Tags, Apply
  previous stash, Undo last commit and Reset All. Double-clicking memory usage opens
  Settings > About.
- The focused editor card puts the tab row above a compact path header and omits that header when the active
  tab has no file path. The header keeps the path and caret-enclosing symbols in one trailing-first trail: the
  file name and innermost symbols survive while the middle folds into one `…`. The marker reveals the first
  hidden folder through `revealInExplorer`.
- The workspace is a canvas of rounded shell cards: activity/sidebar share the navigation card when expanded,
  with a soft divider between rail and sidebar. Collapsing the sidebar leaves the activity rail without that
  divider; each editor pane and terminal/history panel is its own card.
  Gaps replace boundary hairlines; splitters stay transparent until hovered or dragged. The bottom status bar
  stays a full-width straight strip with a top hairline. Welcome cards stack keys under labels; non-text tabs
  omit language; favorites has no visible title.
- There is no full-width title bar: project identity sits in a shared project row atop the navigation card,
  active breadcrumbs in the focused editor card's header below its tab row, and new-chat/new-window actions in
  the activity rail. Any tab keeps the navigation card present so macOS native traffic lights never overlap
  the editor tab row. The sidebar toggle sits in that navigation header: on macOS it is right of the native
  traffic lights and the collapsed rail keeps enough width for both the native controls and the toggle;
  Windows/Linux place it in the compact project row that remains when the sidebar collapses. Hiding a focused sidebar moves focus to the toggle.
  macOS uses native traffic lights over the left edge of the shell and a drag strip inside the navigation card;
  AppKit owns the frame, and window commands need `core:window:allow-*` capabilities.
  Blank welcome, tab-row, breadcrumb-header and navigation drag-strip surfaces move the window while tabs,
  buttons and breadcrumbs keep their own gestures. Windows/Linux mount one custom caption group inside the
  top-right edge card and reserve the top tab row's space.
- Unsaved drafts use Save/Don't Save/Cancel; a failed save never closes the tab. macOS hides on close after
  flushing settings/session; `app:hidden` releases memory and Destroyed reaps PTYs/grants. The agent browser
  skips project flush and PTY/grant reaping ([browser.md](./browser.md)).
- Modal dialogs share `DialogControls.tsx` for an opaque `bg-panel` surface, title, close/action buttons and
  footer spacing. Dialogs with a custom fill start from `dialogFrame` and add exactly one background token.
  Primary actions use accent, destructive primary actions use filled danger, and destructive secondary actions
  use a danger outline; dialogs must not define one-off footer or button styles.

## Keyboard shortcuts

- `commandRegistry` owns defaults/scopes and `commandRuntime` callbacks. The resolver handles platform
  overrides and conflicts; app capture precedes CodeMirror/xterm.
- Managed strokes have one owner; expand Mod before comparison. Close commands are unavailable when a target
  includes a running Agent chat. Native editing and terminal input stay local.
- Recording/reset transfers strokes atomically; global reset confirms. Escape cancels; modifiers, repeats and
  IME never save. Typing, clipboard and undo keys are reserved; explicit Save commits.
- `shortcutOverrides` defaults to `{}`; absent means default and `[]` unbinds. Normalize damaged entries and
  keep unknown ids without executing them across windows.
- `tree.open` opens the focused tree selection and ignores repeat; Quick Open defaults to
  Mod+P/Ctrl+G/Mod+G; line jumps use `:line`. Favorite files use `view.favoriteFiles`, default Mod+E.

## Memory budget

- Query `memoryBudget` at use time; never copy ceilings. Evict inactive states, keep active/dirty, and release
  editor/search/quick-open/Git graph caches on `app:hidden`. Lightweight disables smart completion; reclaim
  clears its cache.
- StatusBar samples process memory on foreground entry and periodically while visible/focused, removing the
  timer in the background. The platform reader and rounding belong to `memoryDisplay.ts`; unavailable samples
  hide the indicator. The heartbeat is transform-only and respects reduced motion.

## Cursors and configuration

- Configuration export precedes About; backup sync defaults off. Transfer: [configuration.md](./configuration.md).
- Cursors: pointer, text, not-allowed with hints, wait while busy, grabbing while dragging. Native cursor
  subclasses preserve platform behavior without retained windows/timers. Caption geometry stays owned by
  `window_cursor.rs`. The context-menu suppressor keeps app menus on non-input surfaces while leaving enabled
  text inputs to platform editing menus.

Git author avatars allow `https://www.gravatar.com` and, for GitHub noreply emails,
`https://avatars.githubusercontent.com` in CSP image sources; other CSP rules stay unchanged.

## Change map

Synchronize window lifecycle, hydration and memory limits; settings and themes own their change maps.
Gate: [checks.md](./checks.md).
