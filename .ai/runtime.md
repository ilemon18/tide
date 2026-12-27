---
summary: Window shell, lifecycle and memory budget
scope:
  - .ai/runtime.md
  - src/App.tsx
  - src/lib/useAppStartup*.ts
  - src/lib/useWindowEvents.ts
  - src/lib/useWorkspaceLifecycle.ts
  - src/lib/workspaceLayout*.ts
  - src/App.test.tsx
  - src/store/ui.ts
  - src/components/Dialogs.tsx
  - src/components/Dialogs.test.tsx
  - src/lib/actions.ts
  - src/lib/actions*.test.ts
  - src/lib/ipc.ts
  - src/main.tsx
  - src/lib/contextMenu*.ts
  - src/lib/focusModality.ts
  - src/components/WorkspaceChrome*.tsx
  - src/components/WindowChrome*.tsx
  - src/components/SidebarChrome*.tsx
  - src/lib/windowDrag*.ts
  - src/lib/dragFrame*.ts
  - src/lib/agentDrop*.ts
  - src/components/Tooltip*.tsx
  - src/components/ActiveBreadcrumbs*.tsx
  - src/components/Splitter*.tsx
  - src/components/TitleBreadcrumbs*.tsx
  - src/lib/breadcrumbLayout*.ts
  - src-tauri/src/window_caption.rs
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
  - src/components/StatusBar*.tsx
  - src/components/Toasts.tsx
  - src/components/PanelState*.tsx
  - src-tauri/src/commands/runtime.rs
  - src/lib/memory.ts
  - src/components/Welcome*.tsx
  - src/components/FavoriteFilesDialog*.tsx
  - src/store/workspace.ts
  - src/store/workspace.startup.test.ts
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

Startup may reveal the shell early. Arm session writes only after restore. Match WebView2 arguments/data directories and separate dev/release configs. See [settings](./settings.md).

- `openWorkspace` claims before switching and releases on cancel. Before switch/close/removal, `actions.ts` closeProjectTabs combines dirty files, recovery copies and [unsent work](./agent-storage.md). Limit removal to its root and recheck ownership before forced teardown.
- One window per project. Any may save the last project. Only main restores sessions and consumes [update windows](./updates.md). Recents exclude open roots. Hover/focus removal clears history only.
- Quit confirms and flushes windows. Keep Save / Don't Save / Cancel and block close on save failure. `RunEvent::Exit` reaps previews, watchers, Git reads, PTYs, Actions and Agent processes. macOS flushes settings/session before hiding. `app:hidden` releases memory, destruction reaps child work. [Browser](./browser.md) skips project flush and PTY/grant cleanup. [Dialogs](./overlays.md) share the stack and keep primary actions visible.

- [Compare](./editor.md) cancels the pending overwrite and stops bulk save or close. Keep only the tab ID in UI state.

## Shell

- Pointer presses suppress action focus rings across the window, including automatic focus in portals. Keep text field feedback and actual focus intact. Keyboard input restores native focus visibility before shortcuts and Tab handling.

- Only shortcut hints opt into `data-tip-keys`. Preserve literal filenames and paths. Shared icon controls use one tooltip and retain their accessible name while busy.

- Retain hidden nav width/view. Activities and reveal reopen it. Reserve project header for Explorer. Keep rail fixed. Lazy-load Git/Structure. Mount only active chat UI. Drag blank caption/tab/path areas without stealing gestures.
- macOS `window_caption.rs` positions native controls before show. Keep Wry insets off. After hydration send per-window visibility via `setCaptionNavigation`. Align first light to visible label/tree inset (`--shell-nav-inset`) and shift caption slot equally (`index.css`). Correct moves and subsequent native frame resets synchronously without forcing nested layout. During live resize retain the aligned zoom origin across layout passes, then realign at resize end. Release on parent, button size or fullscreen changes. Preserve spacing, centering, frame coalescing, fullscreen suspension and observer cleanup. Center badge over draggable caption, extend rail through project row and anchor bottom tools.
- `displayScale` writes only root `--dpr`, `--hairline` and `--splitter-line-offset` before paint and across displays. Rearm on change, ignore stale startup reads and preserve [theme fonts](./themes.md).
- `commandRegistry` owns defaults/scopes/tips/reset. `commandRuntime` dispatches once before editor/terminal. Atomic recording/reset ignores IME/repeat and cancels on Escape. Preserve native editing, AltGr and terminal Ctrl+B. `shortcutOverrides` defaults to `{}`. Missing entries inherit defaults, [] unbinds and unknown ids stay inert.
- `workspaceLayout.ts` restores sidebar view, visibility and sizes per project, including terminal, history and split sizes. Flush on switch. Never launch PTYs or split to restore. Keep status items inline at every width. The theme picker is the only appearance control in the status bar.
- Coalesce drag movement per frame. Discard queued work on cancellation. Keep resize and caret updates local and prefer raw native drop coordinates over scaled matches.
- Share splitter callbacks across keys and pointer. Double-click resets. Never save viewport caps. Delay PanelState loading.

## Lifetime

- `memoryBudget.ts` owns live ceilings. Lightweight trims caches/optional analysis. Profile trims visible rebuildable caches, idle releases after blur and hidden may release documents/search/index/idle data. Retain active, dirty, running, queued, drafted and open-tab work. Persist Agent prefixes before eviction. Sample only visible focused windows. CSP restricts Git avatars to documented hosts.
- Status bar scopes `agent.tasks` and `agent.nextTask` to live window order. Pause toasts on hover/focus. Selecting or copying warning and error text keeps the toast and its action intact. Copy feedback stays local. Dismiss actions on navigation. Only unfocused projects call `api.requestTaskAttention` without chat content.
- Keep deduplicated notifications (`ui.ts`) and palette recency window-local. Retry only current failures.
- Bound session verification by memoryBudget. Retain one result per prior turn, command names/outcomes only. Never auto-save logs. Tab changes invalidate dirty roots and stop/forget closed chats. Reject stale run ids.

- [Voice input](./voice.md) owns recording, upload and draft insertion.
