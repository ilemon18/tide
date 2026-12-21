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
# macOS menu-bar agent progress

Rust owns the macOS-only status item and cross-window task model in [`menu_bar.rs`](../src-tauri/src/menu_bar.rs); other platforms hide the setting. Dock icon/menu stay unchanged.

- A task has one stable frontend task id and moves `Queued → Running → Settled(Success|Failed|Stopped)`. Queue registration and removal are monotonic: late enqueue cannot demote running work, and late removal cannot delete it. Starting a queued item reuses its id and does not increase `total`.
- Counts are disjoint: `running` is executing, `completed` is successful, `remaining` is queued and not started; failures and stops are separate. Counts drive the state machine only and are never shown in the status item or tooltip. When live work ends, the settle delay runs and the outcome frame holds; afterward the rows move into process-session history instead of clearing. New work during the hold starts a fresh batch without dropping earlier completed or stopped rows. Settled history lasts until process exit, with a 32-row cap for the session history and for the settling batch; the menu keeps up to 8 rows and prioritizes running/queued work.
- Display metadata includes a bounded summary and full project name; frontend owns summary rules and Rust re-cleans/caps values. Project initials remain explorer-only. Data stays in memory, never logged, persisted or sent to providers.
- Completion, stop, queue removal, window destruction and exit share one idempotent path. `AppState` owns the model; `durationMs` comes from `Done` and falls back to elapsed time only when cleanup has no `Done`. Workers publish only real changes, merge to the latest snapshot, and sleep to the next settle/outcome deadline; AppKit stays on the main thread.
- The template `NSStatusItem` stays visible while the setting and agent are enabled, using one system-thickness square slot with a 20pt template icon and no title or numbers. Idle shows a static Tide mark; queued/running work switches to a distinct open-ring Loading glyph whose generated template frames are advanced by a main-thread run-loop timer, so mirrored status items on every display redraw in step instead of an animation living only on the primary button layer. Task updates do not rebuild the icon or restart the frame cycle. An all-success or failed/stopped batch switches to a success or alert frame for the existing outcome hold and then returns to Idle while its rows remain in the menu. New work during the hold resumes Loading. Opening the menu pauses motion and restores the static Loading frame for AppKit highlighting; closing resumes the cycle. Reduce Motion keeps the icon static. Tooltip and accessibility labels use localized state copy; an idle session with retained history says “Agent Tasks” rather than “No agent tasks”. Disabling hides the item without touching Dock; completed session history stays in memory for the next enable, and live queued/running work is retained.
- The native menu shows the provider icon, a left-bounded summary, and shared right-aligned project and outcome columns. The outcome column ends at the menu content edge: localized status is colored as a semantic secondary cue (running orange so it remains legible on the blue active-menu highlight, completed green, failed red, queued/stopped muted), and settled duration follows in the same right-aligned block (`42s`, `1m 05s`, `1h 01m 01s`, matching `src/lib/agentDuration.ts`) without reserving an empty duration slot for live rows. Clicking a row with an existing owner window unhides, raises, and focuses that window, then sends `menu-bar:open-chat` only to it so its chat tab becomes active; other windows are untouched, and missing-owner rows disable. Completed/started rows update in place while the menu stays open, and completed rows remain after the outcome hold until process exit; only a truly empty session shows one disabled message, and a capped list says only “More tasks” without a count.
- `agentMenuBarProgress` is shared, default on and migration-backed at schema 34; disabling hides the item without clearing the process-session task list.
