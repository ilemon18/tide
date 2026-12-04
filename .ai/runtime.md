---
summary: Window shell, lifecycle and memory budget
scope:
  - .ai/runtime.md
  - src/App.tsx
  - src/App.test.tsx
  - src/store/ui.ts
  - src/components/Dialogs.tsx
  - src/components/Dialogs.test.tsx
  - src/lib/actions.ts
  - src/lib/actions*.test.ts
  - src/lib/ipc.ts
  - src/main.tsx
  - src/lib/contextMenu*.ts
  - src/components/TitleBar.tsx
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

App owns hydration/windows; `memoryBudget.ts` owns memory limits. Settings: [settings.md](./settings.md);
themes: [themes.md](./themes.md); updates: [updates.md](./updates.md).

## Windows and startup

- On Windows, every window passes `additionalBrowserArgs` that disable WebView2's occluded-window render
  pause and background timer throttling, so a covered or unfocused window does not replay a burst of layout
  work on return. `tauri.conf.json`, `create_window` and the browser window must use the same string: WebView2
  shares one data directory and rejects mismatched arguments.
- `pnpm tauri dev` and debug app bundles use `tauri.dev.conf.json` (`Tide Dev` / `com.aitify.tide.dev`) so they have separate OS app identity and app-data directories from installed Tide. Release builds keep `tauri.conf.json` and the production identity.
- Welcome orders Open file/folder; exact grants release on Destroyed. Recents exclude open roots;
  `RECENT_PROJECT_LIMIT` (Welcome.tsx) caps 12 cards; `.welcome-project-grid` adapts to 2/3/4 columns by pane width.
  Current status shares the heading; `openWorkspace` owns dirty consent/
  other-window focus; menus: new-window/remove.
- Favorite files are an initially empty global list in `session.json`; mutations serialize under `SESSION_LOCK`
  and broadcast across windows. `favoriteFilesVisible` toggles the status-bar entry; hiding it keeps the command
  and Welcome section. Welcome shows eight cards; the list dialog loads on open, and `Mod+E` opens it.
  Removing a favorite leaves disk untouched; deleting is separately confirmed and accepts only a saved regular
  file. Reveal-in-folder verifies the exact canonical favorite before opening its parent; it never grants or
  switches workspaces.
- Explorer/Search always show; hidden views retain commands. Disabling the current view opens Explorer;
  `tasksEnabled` controls Tasks.
- Git, Structure and Tasks panels load their UI chunks only when selected; the Git background/menu
  controllers remain app-level for configured fetch and global command handling. The shared Git store stays
  available to editor diff, blame and conflict handling. Agent chat UI mounts only for the active chat,
  while the app-level event bridge and saved session store continue handling background turns.
- Mod+Shift+A opens Agent from any surface; Mod+A stays native and dialogs/overlays block app shortcuts.
- `useUi.page` keeps workspace mounted/inert behind history. Workspace edit/tab/terminal/context commands
  are unavailable there; Find targets history; hidden Agent handlers consume no input ([agent-storage.md](./agent-storage.md)).
- One window per project; `IS_PRIMARY_WINDOW` persists editor/chat state. Restore the last focused layout;
  blank windows never overwrite it. Focus refreshes Git; after a background gap it also reconciles open tabs
  and the tree.
- OS "Open with Tide" launches pass one exact file path. A second launch queues the path for the focused
  window and signals its frontend; the frontend drains after startup so file opens are not lost before its
  event listener mounts. macOS Finder file associations arrive as `RunEvent::Opened` URLs and use the same
  queue as CLI and second-instance launches. The per-window queue is deduplicated, capped at 32 paths and
  cleared on window close.
- The status-bar branch switcher, Pull, Fetch and Git Graph controls follow the active repository and remain
  available when the Source Control activity is hidden. Branch checkout keeps its switching state until Git
  status refreshes, so the branch label updates before the status bar re-enables. Release its busy state once;
  the remaining worktree refresh must not release a subsequent Git operation's lock.
- Unsaved drafts use a three-way dialog: Save runs the registered file/diff savers, Don't Save discards,
  Cancel leaves the tabs open. A failed save never closes the tab.
- macOS hides on close: Rust flushes settings/session, then destroys; `app:hidden` releases memory and
  `Destroyed` reaps PTYs/grants. Window commands need `core:window:allow-*` in
  `src-tauri/capabilities/default.json`.
- The agent browser window (`browser-*`) is not a project window: it skips the flush/hide path and the
  PTY/grant reaping, and every blank-window, cycling, second-launch and Dock-reopen rule excludes it
  ([browser.md](./browser.md)).

- The editor-region ResizeObserver only runs while a terminal panel exists. Previously every window-resize
  frame set state and re-rendered the whole workspace for a height only `TerminalPanel` consumed.

## Keyboard shortcuts

- `commandRegistry` owns defaults/scopes, `commandRuntime` callbacks. The resolver handles platform overrides/
  conflicts; app capture precedes CodeMirror/xterm; settings/palette/tooltips share it.
- Managed strokes have one owner; expand Mod before comparison. Close commands are
  unavailable while a target includes a running Agent chat. Native editing and terminal input stay local.
- Recording/reset transfers strokes atomically; global reset confirms. Escape cancels; modifiers/repeats/IME
  never save. Typing/clipboard/undo keys are reserved; explicit Save commits.
- v14 `shortcutOverrides` defaults to `{}`; absent means default, `[]` unbinds. Normalize damaged entries
  without resetting other settings, keep unknown ids but never execute them, and share across windows.
- `ShortcutSettings`: searchable, read-only Alt gesture help in six locales.
- `tree.open` (Mod+Enter) opens the focused tree selection and, like close/delete actions, ignores key repeat;
  `context.openOrLatest` now only drives the Agent chat's jump-to-latest. Tree viewport paging lives in
  [file-tree.md](./file-tree.md).
- Quick Open defaults to Mod+P / Ctrl+G / Mod+G; line jumps use the same picker (`:line`), no default binding.
- Favorite files use the configurable `view.favoriteFiles` command, default `Mod+E` (Ctrl+E on Windows/Linux).

## Memory budget

- Query `memoryBudget` at use time; never copy ceilings. Evict inactive states (keep active/dirty) and
  release editor/search/quick-open and Git graph caches on `app:hidden`. Lightweight disables `smartCompletion`; reclaim
  clears its completion cache via `clearCompletionCache`.
- StatusBar samples the host process resident set immediately on foreground entry and every 30 seconds while
  visible and focused; it removes the timer in the background and samples again on return. Linux reads `VmRSS`,
  macOS reads Mach task info and Windows reads the process working set. `memoryDisplay.ts` owns this lifecycle,
  the interval and MB rounding; unavailable samples hide the indicator without a monitor dependency.
  The single inline value uses a transform-only CSS heartbeat with no JS timer or explicit `will-change`; disable
  motion when the OS requests reduced motion.

## Cursors and configuration

- Configuration export precedes About; backup sync defaults off. Transfer/recovery and the primary-window
  scheduler are owned by [configuration.md](./configuration.md).
- `index.css`: actions=pointer, text=text, unavailable=not-allowed with hints, busy=wait, drag=grabbing.
  `window_cursor.rs` uses ivar-free cursor subclasses, preserving native actions/layout without retained
  windows/timers. Tests guard instance size/reuse.
  Caption: original Y, X minus 4px; no native layout overrides.
- The global webview context-menu suppressor keeps app context menus on non-input surfaces while leaving
  enabled text inputs and textareas to the platform editing menu (paste/copy/cut/select-all).

Git author avatars permit only https://www.gravatar.com in CSP img-src; script/connect rules remain unchanged. Only the selected detail mounts an image.

## Change map

Synchronize window lifecycle, hydration and memory limits; settings and themes have their own change maps.
Gate: [checks.md](./checks.md).
