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
- Welcome lists Open file then folder. Recents exclude open roots and respect `RECENT_PROJECT_LIMIT`.
  `openWorkspace` handles dirty consent and window focus. Favorite files share a locked session list.
  `favoriteFilesVisible` hides only the status entry. Removal leaves disk intact.
- Only projectless, tab-free Welcome omits navigation. Collapsing via `sidebarVisible` hides the nav card,
  activity rail, splitter and gutter while keeping sidebar width and view. The fixed caption-row toggle
  reopens it; activities and explorer/search/reveal also reopen it. Explorer/Search always show. Hidden
  views retain commands. Disabling the current view selects Explorer. Welcome opens or activates a tab
  without taking the view highlight.
- Show up to three independently dismissible toasts. Wrap long paths within the shell.
- Git and Structure UI chunks load only when selected; Git background/menu controllers remain app-level.
  Agent chat UI mounts only for the active chat.
- Git reads cancel by window/repository on release; application shutdown cancels all remaining jobs.
- Mod+Shift+A opens Agent from any surface; Mod+A stays native. History keeps the workspace mounted but inert.
- One window per project; `IS_PRIMARY_WINDOW` persists editor/chat state. Restore the last focused layout; blank
  windows never overwrite it. Focus refreshes Git; after a background gap it reconciles tabs and tree.
- OS file launches use one exact path. A second launch queues it for the focused window; macOS Finder URLs use
  the same queue. The queue deduplicates, caps at 32 paths and clears on close. macOS declares `public.folder` in
  `CFBundleDocumentTypes`, so a folder dropped on the Dock icon (or Open With) also arrives through
  `RunEvent::Opened`. With nothing open yet it is queued to the starting window and opened there as the sole
  window, skipping the saved-project restore; once a project is open it opens or focuses that project's window.
- Status-bar branch/Pull/Fetch/Git Graph follow the active repository and stay available with Source Control
  hidden. Checkout keeps switching state until status refreshes.
- Clicking activity-bar Source Control opens its panel and activates Git Graph for a Git repository; its
  keyboard shortcut opens the panel only. Ordinary directories keep the initialization hint, and leaving Graph
  restores the previous editor layout.
- The navigation-card project badge menu groups window controls, a nested Git menu, project actions, Settings
  and About; complete quit confirms, closes windows through the normal flush path, then lets `RunEvent::Exit` reap
  live previews, watchers, Git reads, PTYs, Git Actions and Agent processes. The Git menu includes Sync Tags, Apply
  previous stash, Undo last commit and Reset All. Double-clicking memory usage opens
  Settings > About.
- The focused card shows path and caret symbols below tabs only for file paths. Keep filename and inner
  symbols, fold middle crumbs into one `…` revealing the first hidden folder via `revealInExplorer`.
- Rounded cards separate navigation (rail and sidebar with soft divider), editor panes, terminal and
  history. Use gaps and transparent splitters until hover/drag. The straight full-width status strip has
  a top hairline. Welcome keys sit below labels. Omit language on non-text tabs and the favorites title.
- The expanded navigation card holds project identity above the rail; the rail holds new chat/window.
  The borderless sidebar toggle stays in the caption row in both states, sharing the 40px primary tabbar
  centerline with native macOS traffic lights and back/forward controls (or the Windows/Linux top-left row).
  Hiding a focused sidebar focuses it; the collapsed primary tabbar or maximized terminal reserves matching
  left clearance so tabs stay clear. AppKit owns the frame. Window commands require `core:window:allow-*`.
  Windows/Linux keep the compact project row and reserve tab space for one custom caption group in the
  top-right card. No full-width title bar.
- Drag from blank Welcome, tab row, breadcrumb header or navigation drag strip. Preserve tab, button
  and breadcrumb gestures.
- Unsaved drafts use Save/Don't Save/Cancel; a failed save never closes the tab. macOS hides on close after
  flushing settings/session; `app:hidden` releases memory and Destroyed reaps PTYs, Git Actions and grants. The agent browser
  skips project flush and PTY/grant reaping ([browser.md](./browser.md)).
- Modal dialogs share `DialogControls.tsx` for an opaque theme `bg-popup` surface, title, close/action buttons
  and footer spacing. Dialogs with a custom fill start from `dialogFrame` and add exactly one background token.
  Primary actions use accent, destructive primary actions use filled danger, and destructive secondary actions
  use a danger outline; dialogs must not define one-off footer or button styles. Confirmation message bodies
  cap long content to a scrollable viewport region while keeping the action row visible.

## Keyboard shortcuts

- `commandRegistry` supplies platform defaults/scopes for dispatch, tips and reset. `commandRuntime`
  owns handlers. Capture before CodeMirror/xterm. Expand Mod for conflict checks. One owner per stroke.
  Preserve native editing and terminal input. Running Agent targets block close.
- Recording/reset transfers bindings atomically. Confirm global reset. Escape cancels. Ignore modifiers,
  repeats and IME. Reserve typing, clipboard and undo. Save explicitly. Normalize `shortcutOverrides`
  (default `{}`). Missing uses defaults, `[]` unbinds. Keep unknown ids inert across windows.
- Ignore repeat for sidebar (Mod+B), Back/Forward (Alt+Left/Right, macOS Ctrl+Minus/Ctrl+Shift+Minus)
  and `tree.open` (focused selection). Keep terminal Ctrl+B local. Skip history in terminal, IME and
  non-editor inputs. Quick Open uses Mod+P/Ctrl+G/Mod+G and `:line`. `view.favoriteFiles` uses Mod+E.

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
