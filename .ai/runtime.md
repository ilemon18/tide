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
  - src/components/WindowChrome*.tsx
  - src/components/SidebarChrome*.tsx
  - src/lib/windowDrag*.ts
  - src/components/ActiveBreadcrumbs*.tsx
  - src/components/Splitter*.tsx
  - src/components/TitleBreadcrumbs*.tsx
  - src/lib/breadcrumbLayout*.ts
  - src-tauri/src/window_cursor.rs
  - src-tauri/Cargo.toml
  - src/lib/memoryBudget*.ts
  - src/lib/memory.test.ts
  - src/lib/useMemoryProfile.ts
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

- Every Windows window uses identical `additionalBrowserArgs` to disable WebView2 pause/throttling; the
  shared data directory rejects mismatches. Dev uses `tauri.dev.conf.json`, releases `tauri.conf.json`.
- Welcome lists Open file then folder. Recents exclude open roots and respect `RECENT_PROJECT_LIMIT`.
  `openWorkspace` handles dirty consent and window focus. Favorite files share a locked session list.
  `favoriteFilesVisible` hides only the status entry. Removal leaves disk intact.
- Only projectless, tab-free Welcome omits navigation and its toggle. Collapsing via `sidebarVisible` hides
  the nav card, activity rail, splitter and gutter while keeping sidebar width and view. The caption-row
  toggle moves to the primary row and reopens it; activities and explorer/search/reveal also reopen it.
  Explorer/Search always show. Hidden
  views retain commands. Disabling the current view selects Explorer. Welcome opens or activates a tab
  without taking the view highlight.
- Show up to three independently dismissible toasts. Wrap long paths within the shell.
- Git and Structure UI chunks load only when selected; Git background/menu controllers remain app-level.
  Agent chat UI mounts only for the active chat.
- Git reads cancel by window/repository on release; application shutdown cancels all remaining jobs.
- Mod+Shift+A opens Agent from any surface; Mod+A stays native. History keeps the workspace mounted but inert.
- One window per project; `IS_PRIMARY_WINDOW` persists editor/chat state. Restore the last focused layout; blank
  windows never overwrite it. Focus refreshes Git; after a background gap it reconciles tabs and tree.
- OS launches use one exact path; a second launch queues it for the focused window, including Finder folders via
  `public.folder` and `RunEvent::Opened`. Queue deduplicates, caps at 32, clears on close, and opens the
  sole path when empty, skipping saved restore; once a project is open it opens or focuses that project window.
- Status-bar branch/Pull/Fetch/Git Graph follow the active repository and stay available with Source Control
  hidden. Checkout keeps switching state until status refreshes.
- Clicking activity-bar Source Control opens its panel and activates Git Graph for a Git repository; its
  keyboard shortcut opens the panel only. Ordinary directories keep the initialization hint, and leaving Graph
  restores the previous editor layout.
- The project badge menu groups window controls, nested Git actions, project actions, Settings and About;
  complete quit confirms, flushes windows, then lets `RunEvent::Exit` reap live previews, watchers, Git reads,
  PTYs, Git Actions and Agent processes. Git includes Sync Tags, Apply previous stash, Undo last commit and
  Reset All. Memory double-click opens About.
- The focused card shows path and caret symbols below tabs only for file paths. Keep filename and inner
  symbols, fold middle crumbs into one `…` revealing the first hidden folder via `revealInExplorer`.
- Rounded cards separate navigation (rail and sidebar with soft divider), editor panes, terminal and
  history. Use gaps and transparent splitters until hover/drag. The straight full-width status strip has
  a top hairline. Welcome keys sit below labels. Omit language on non-text tabs and the favorites title.
- The project badge aligns over rail icons along their hairline; label and header actions sit
  in the sidebar column, label at the tree's first-level inset. The rail holds new chat/window. Top-edge
  Welcome, navigation, editor, maximized terminal and history share 40px caption rows. macOS traffic lights
  own the leading slot; the sidebar toggle follows when navigation can move, and focus follows collapse.
  Windows/Linux caption buttons own the trailing slot of the actual top-right row (right row split, maximized
  terminal/history) after tab actions, in flow, not overlays or padding. AppKit owns the frame; commands
  require `core:window:allow-*`. No full-width title bar.
- Tab strips are the only flexible caption content; narrow panes fold secondary tab actions into one overflow
  while window controls stay fixed. Drag from blank Welcome/caption rows/tab/breadcrumb headers; preserve
  tab, button and breadcrumb gestures.
- Unsaved drafts use Save/Don't Save/Cancel; a failed save never closes the tab. macOS hides on close after
  flushing settings/session; `app:hidden` releases memory and Destroyed reaps PTYs, Git Actions and grants. The agent browser
  skips project flush and PTY/grant reaping ([browser.md](./browser.md)).
- Dialogs share `DialogControls.tsx`: opaque theme `bg-popup`, title, close/action buttons and footer spacing.
  Custom fills start at `dialogFrame` plus one background token. Primary uses accent, destructive primary
  filled danger, destructive secondary a danger outline; no one-off footer or button styles. Confirmation
  bodies scroll while actions remain visible.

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

- `memoryBudget.ts` is the single profile clock and owns all ceilings, including tree directories/chains,
  terminal backlog, Agent working windows/prefetch and the existing editor/Git/search limits. Query it at use
  time; never copy ceilings. React reads the profile through `useMemoryProfile`, and settings commit changes
  to that clock before notifying surface subscribers.
- Reclamation has distinct levels: `profile` only trims safe caches while visible; `idle` drops rebuildable
  caches after blur; `hidden` may release documents, search results, index/tree caches and idle Agent data.
  Active, dirty, running, queued and drafted work stays resident. Agent prefixes persist before eviction, and
  inactive persisted chats reload when selected. Lightweight disables smart completion, import links, inline
  blame, eager Quick Open and decorative file-tree motion; functional loading feedback stays on.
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
