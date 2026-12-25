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
  - src/components/WorkspaceChrome*.tsx
  - src/components/WindowChrome*.tsx
  - src/components/SidebarChrome*.tsx
  - src/lib/windowDrag*.ts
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
  - src/components/StatusBar.tsx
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

`App` owns hydration/windows; `memoryBudget.ts` owns ceilings. Settings: [settings.md](./settings.md); themes: [themes.md](./themes.md); updates: [updates.md](./updates.md). WebView2 arguments/data directories must match; dev and release use separate configs.

- `openWorkspace` claims before switching and releases on cancel. In `actions.ts`, `closeProjectTabs` combines
  dirty files, recovery copies and [unsent Agent work](./agent-storage.md) before switching, closing or removing
  a project. Scope removal to its root and recheck ownership before forced teardown.
- Recents exclude open roots. Welcome shows removal on hover or keyboard focus. Removal only clears history. Hidden navigation preserves width/view; activities, Explorer or reveal reopen it. One window exists per project and any project window may save the last project. Only main restores the session and consumes [update windows](./updates.md).
- Git/Structure chunks load lazily and only the active chat mounts Agent UI. Native controls keep caption slots. Blank caption/tab/path areas drag without stealing gestures.
- On macOS `window_caption.rs` positions native buttons before show. After hydration `App` sends each window's navigation visibility via `setCaptionNavigation`. Align the first light with the project label and top-level tree inset (`--shell-nav-inset` in `index.css`) when visible and shift the caption slot by the same amount in `index.css`. Preserve native spacing, vertical center, frame coalescing, fullscreen suspension and observer cleanup. Keep Wry insets disabled. Center the project badge in the macOS caption with draggable space around it. Extend the activity bar upward by the project row height defined in `index.css` and keep bottom controls anchored.
- `displayScale` owns display DPR: before first paint and on cross-screen changes it writes only `--dpr`, `--hairline` and `--splitter-line-offset` to the root for physical-pixel hairlines; it never changes font weights ([themes.md](./themes.md)).
- Complete quit confirms, flushes windows and lets `RunEvent::Exit` reap previews, watchers, Git reads, PTYs, Actions and Agent processes. Unsaved prompts keep Save / Don't Save / Cancel and failed saves never close. macOS hides after flushing settings/session; `app:hidden` releases memory and destruction reaps child work. Browser skips project flush and PTY/grant cleanup ([browser.md](./browser.md)); dialogs share the overlay stack and keep their primary actions visible ([overlays.md](./overlays.md)).
- `commandRegistry` owns defaults/scopes/tips/reset; `commandRuntime` dispatches before editor/terminal input with one owner per stroke. Recording/reset is atomic, Escape cancels, IME/repeat are ignored, native editing and terminal Ctrl+B stay intact. `shortcutOverrides` defaults `{}`: missing uses defaults, `[]` unbinds and unknown ids stay inert.
- `memoryBudget.ts` is the live clock; never copy ceilings. Lightweight trims caches/optional analysis; `profile` trims visible rebuildable caches, `idle` releases after blur and `hidden` may release documents/search/index/idle data. Active, dirty, running, queued, drafted and open-tab work stays resident; persist Agent prefixes before eviction. Memory samples only while visible/focused; CSP allows only documented Git avatar hosts.
- The status bar hosts [Agent tasks](./agent.md) and registers `agent.tasks` and `agent.nextTask` while mounted.
  Resolve the latter at invocation, cycling through the window's current attention rows in display order.
  Actionable toasts dismiss on navigation. Only unfocused project
  windows request informational OS attention through `api.requestTaskAttention`, without transmitting chat content.
- Verification batches are session-only and bounded by `memoryBudget.ts`. Keep only command names and outcomes
  for prior turns, one result per turn. Tab changes invalidate dirty roots and stop and forget closed chats.
  Late results must match the run id. No automatic log persistence.
- WelcomeGuide remembers folding and shows live shortcuts. On demand, `welcome_tools` checks known executables without launching them or disclosing paths.
- Shell and editor splitters reuse pointer resize callbacks for keyboard steps and delegate double-click reset to the owner. Viewport caps never persist on window resize. PanelState delays lazy loading feedback. Toast timers pause while hovered or focused.
- Rearm the DPR probe on each change and ignore stale startup scale reads. AltGr text stays with the keyboard layout.
