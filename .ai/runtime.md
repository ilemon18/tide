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
  - src/lib/doubleShift*.ts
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
# Window lifecycle

- Start lists recent projects and favorite files in separate single columns capped by `START_LIST_LIMIT` in `Welcome.tsx`. Exclude open roots before limiting recents. Reveal removal on row hover or keyboard focus and keep it visible on touch-only devices. Fade in only on normal profiles with motion enabled. Remove only the selected list entry, never the file or folder on disk.
- Only secondary `?welcome` without `open` may load recents with [settings](./settings.md) and reveal before fonts/pending opens. Keep slow-restore fallback. Explicit CLI roots skip saved project opening. Open additional queued Dock projects in separate windows, continuing after failures. Drain workspaces before files. Defer writes until restored. Match WebView2 args/data dirs per dev/release config.
- One window per project. Any can save the last project. Skip unchanged layout writes only after comparing the locked disk session. Only main restores sessions and [update windows](./updates.md). Recents may overlap Git Actions migration and tree reads. Publish Git roots after migration. Preserve newer events. Exclude open roots. Hover/focus removal clears history only.
- `openWorkspace` claims before switching and releases on cancel. `actions.ts` `closeProjectTabs` groups dirty files, recovery copies and [unsent work](./agent-storage.md) before switch/close/removal. Remove by root. Recheck owner before teardown. [Compare](./editor.md) interrupts bulk save/close. UI retains only tab ID.
- Confirm quit (Save/Don't Save/Cancel). Flush windows. Failed saves block close. `RunEvent::Exit` reaps previews, watchers, Git reads, PTYs, Actions and Agent processes. macOS flushes settings/session before hide. `app:hidden` releases memory. Destruction reaps child work. [Browser](./browser.md) skips project flush and PTY/grant cleanup.

- On macOS keep Wry’s custom protocol task cleanup (0.58.2 in `src-tauri/Cargo.lock`). Keep Rust unwinding enabled so objc2 can catch WebKit exceptions when cancellation races with a response. After setup, replace only the latest Rust panic metadata in the app log directory. Exclude payloads and absolute paths. Native crashes still need the OS report and [release symbols](./release.md).

## Shell

- Pointer hides action rings even on portal autofocus. Keep focus and field feedback. Keyboard restores rings before shortcuts/Tab. [Dialogs](./overlays.md) share stack and keep primary actions visible. Busy icons keep names and shared tooltips. Reserve `data-tip-keys` for shortcuts. Keep paths literal.
- Activities/reveal restore nav width/view. Keep Explorer-only header, fixed rail through project row, anchored tools and centered badge. Lazy-load Git/Structure. Mount active chat only. Drag blank caption/tab/path only. Windows replaces the nav caption with a caption-height project row (blank space drags) and keeps the toggle on the visible editor or maximized terminal.
- macOS `window_caption.rs` aligns controls before show without Wry insets. Hydrate then send per-window `setCaptionNavigation`. Align first light/slot to `--shell-nav-inset` (`index.css`). Fix moves/resets synchronously without nested layout. Pin zoom origin during resize, realign afterward. Release on parent/size/fullscreen changes. Keep spacing/centering. Coalesce frames, pause in fullscreen, clean observers.
- `displayScale` writes only root `--dpr`, `--hairline` and `--splitter-line-offset` before paint and across displays. Rearm changes, reject stale reads and preserve [fonts](./themes.md).
- Double Shift opens Search Everywhere only on isolated taps outside dialogs, ordinary fields and terminal input. Preserve modifier chords and composition.
- `commandRegistry` owns defaults/scopes/tips/reset. `commandRuntime` dispatches once before editor/terminal. Atomic recording/reset ignores IME/repeat. Escape cancels. Preserve native editing, AltGr and terminal Ctrl+B. `shortcutOverrides` defaults to `{}`. Missing inherits the selected preset, `[]` unbinds, unknown ids stay inert.
- `workspaceLayout.ts` restores per-project nav view/visibility and nav/terminal/history/split sizes. Never spawn PTYs or split. Flush on switch. Inline status items. Theme picker alone controls appearance.
- Coalesce drags per frame, discard on cancel, prefer native drop coordinates. Local resize/caret updates. Share splitter key/pointer handlers. Double-click resets. Never save viewport caps. Delay PanelState loading.

- `memoryBudget.ts` caps caches and verification. Lightweight trims optional analysis. Trim visible rebuildable caches, release idle data after blur and documents/search/index when hidden. Retain active, dirty, running, queued, drafted and open-tab work. Persist Agent prefixes before eviction. Sample visible focused windows only. CSP limits Git avatar hosts.
- `agent.tasks`/`agent.nextTask` follow live window order. Scope `ui.ts` deduplication and palette recency per window. Pause toasts on hover/focus. Preserve warning/error actions during selection/copy with local feedback. Dismiss on navigation. Retry current failures only. Unfocused projects only, `api.requestTaskAttention` excludes chat content.
- Keep one result per verified turn (command names/outcomes only). No log auto-save. Tab changes invalidate dirty roots and stop/forget closed chats. Reject stale run ids. [Voice](./voice.md).

Release [MCP](./mcp.md) grants with window roots and stop the listener on exit.
