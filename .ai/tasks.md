---
summary: Project tasks, process execution and Problems diagnostics
scope:
  - .ai/tasks.md
  - src/store/tasks*.ts
  - src/lib/problemParser*.ts
  - src/components/TasksPanel*.tsx
  - src-tauri/src/commands/tasks.rs
  - src-tauri/src/commands/mod.rs
  - src-tauri/src/state.rs
  - src-tauri/src/main.rs
keywords:
  - tasks
  - problems
  - diagnostics
  - process
  - command
  - 任务
  - 问题
  - 诊断
---
# Project tasks and Problems

## Ownership

Rust `commands/tasks.rs` discovers and runs project commands; `AppState` owns task process lifetimes and
reaps them on workspace release, window destruction or app exit. The frontend task store owns definitions,
live output, execution state and parsed Problems; `problemParser.ts` never opens paths.

## Discovery and execution

- Tasks come from `.tide/tasks.json`, package scripts, Makefile targets, Cargo.toml, go.mod and Python test
  markers. Custom cwd is relative to the authorized root; validate traversal, symlink escapes and directory
  type at discovery and execution, and pass cwd separately, never through shell `cd`. Config reads are
  bounded. Script/Make names reject shell metacharacters and leading options; discovery never executes.
- Execution ids and listeners exist before spawn. Emit UTF-8-safe output only to the owning window and drain
  readers before exit. Never hold the child mutex while a process runs. Stop/cleanup reaps the process tree
  once. Native concurrency/config limits and frontend output/history/Problem limits stay with their owners;
  output is not persisted.
- Git Actions reuse this lifecycle with quiet capture: require a standard working repository, keep output out
  of task events/history, and return only a bounded failure tail for the Git error dialog.
- Windows multiline commands use temporary UTF-8 batch files removed after cleanup; Unix uses `/bin/sh -c`.
- `.tide/tasks.json` is `{ "tasks": [{ "id", "label", "command", "cwd" }] }`; `id` and `command` are unique
  and required, `label` falls back to id and `cwd` defaults to the workspace root.

## Problems

- Accept `path:line:column`, `path(line,column)` and Rust message-before-arrow output. Keep only relative
  workspace paths; reject URL, absolute and traversal paths before `tabs.openAt`. Resolve relative to task cwd
  and preserve one-based coordinates.
- Combine diagnostics across tasks; reruns replace only that task's diagnostics. Ignore late discovery/events
  for released roots; run/stop failures use localized toasts.

## Settings

`tasksEnabled` defaults on, migrates in settings, and is shared across windows. Settings and the checklist
write this switch; there is no separate visibility setting. Disabling stops live runs. Tasks UI is lazy-loaded
only while selected; process/output state stays in the store. Keep Rust/frontend defaults and locales aligned:
[settings.md](./settings.md).

## Change map

Coordinate discovery, execution, parsing and limits; tests live beside owners. Gate: [checks.md](./checks.md).
