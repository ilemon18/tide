---
summary: macOS menu-bar task progress, menu and native ownership
scope:
  - .ai/menu-bar.md
  - src-tauri/src/menu_bar.rs
  - src/lib/agentMenuBar.ts
  - src/lib/agentMenuBar.test.ts
  - assets/status-bar/**
  - scripts/make-status-icon.mjs
keywords:
  - menubar
  - task
  - progress
  - macOS
  - 任务
  - 进度
---
# macOS menu-bar tasks

[`menu_bar.rs`](../src-tauri/src/menu_bar.rs) owns the macOS-only status item, cross-window model and limits. Leave Dock unchanged. Hide settings elsewhere.

- `AppState` keys one row per open conversation by (owner window, chat_id). First queue/start creates it. Repeat work reuses it. Track queue, active task_id/run_id and last settled outcome/duration. Reuse queued ids on start. Late queue changes or mismatched completions cannot displace running work.
- Window-local monotonic IPC revisions order queue/start/close. Closing the last split instance records its revision and removes even settled rows. Reject older IPC. Reopened work needs a newer revision. Window destruction drops all owned rows.
- Completion, stop, unqueue, close, destruction and exit share idempotent cleanup. Use durationMs from Done or elapsed time only without Done. Workers coalesce changes to the latest snapshot and sleep until settle/hold deadlines. AppKit stays on the main thread.
- Count each row once as running, queued, successful, failed or stopped. Keep counts internal. Show at most MAX_MENU_TASKS in running, queued, newest-settled order. Indicate overflow without counts. Only empty sessions show a disabled message.
- For queued/live turns the frontend supplies summary and full project name. Rust sanitizes and caps both. No project initials, logging, persistence or provider access.

## Status and menu

- While enabled, keep one template icon without text. Idle → Loading for live work → delayed success or alert for failure/stop → Idle. New work resumes Loading without dropping settled rows. Use the main-thread run loop to synchronize displays without restarting on updates, pause motion during menu tracking and honor Reduce Motion. Localize tooltips and accessibility labels. Idle with retained rows still means Agent Tasks.
- Update open task items in place. Show provider, bounded summary, aligned project and localized outcome. Prepend settled duration per `src/lib/agentDuration.ts`. Keep status legible on selection. Until tab close, clicks unhide, raise and focus only the owner and emit `menu-bar:open-chat` to it. Disable missing owners.
- Rebuild optional sections at popup only when enabled and nonempty. Open Windows uses `AppState.window_entries()` from grants and `dock_menu::display_name` from session.json with basename fallback. Focus without chat navigation. Disable closed windows.
- Frequently Used Files reads session.json favorite_files like the status picker. Skip missing files, sort by newest disk modification with stable favorite ties and cap at MAX_MENU_FAVORITE_FILES. Show name and absolute parent if present. At click, `pick_frontmost_window` prefers key, last focused, then visible non-minimized project window. Disable without a project window. Raise/focus it, queue the absolute path in its `AppState.pending_file_opens` and emit `app:open-file`. Use the deepest containing root or exact external grant.
- Menu Bar settings in `SettingsView.tsx` gate all three default-on preferences on agentEnabled. Shared agentMenuBarProgress migrated at schema 34. Disabling hides without losing rows or live work. Schema 35 backfills agentMenuBarWindows and agentMenuBarRecentFiles via serde defaults.
