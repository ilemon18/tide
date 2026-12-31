---
summary: PTY output, keyboard, IME and geometry
scope:
  - src/components/ServiceList*.tsx
  - .ai/terminal.md
  - src/components/TerminalView.tsx
  - src/components/TerminalDock.tsx
  - src/components/TerminalPanel.tsx
  - src/components/TerminalPanel.test.tsx
  - src/components/TerminalTools*.tsx
  - src/lib/terminalTools*.ts
  - src/lib/projectShortcuts*.ts
  - src/lib/terminalLayout*.ts
  - src/lib/terminalPanelLoader.ts
  - src/lib/terminalOutput*.ts
  - src/lib/terminalGitSync*.ts
  - src/lib/terminalInput*.ts
  - src/lib/terminalThemeReport*.ts
  - src/store/terminal*.ts
  - src/lib/keys.ts
  - src-tauri/src/commands/terminal.rs
  - src-tauri/src/state.rs
  - src/components/TerminalContextAction.tsx
  - src/components/EditorContextActions.test.tsx
  - src/lib/terminalSelection*.ts
  - src/lib/terminalActions*.ts
  - src/lib/terminalClipboard*.ts
keywords:
  - terminal
  - pty
  - xterm
  - keyboard
  - 终端
  - 键盘
---
# Terminal and PTY

Rust owns PTY lifetime and reaping; frontend sends input/resize/close and consumes events. Hidden terminals pause parsing/writes and retain a bounded surrogate-safe tail; activation replays without recreating xterm. Limits live in `memoryBudget`/settings.

- Hover/focus may preload panel code only. Load WebGL only when enabled. Reuse unchanged grids across activation while preserving repaint and focus.
- Header controls create/maximize/hide/kill. Hide keeps shells/ids/views; only tab close or kill ends processes. A submitted command plus quiet output requests one repo reconciliation per idle period using a single deadline per PTY; exit flushes and teardown clears it.
- Spawned shells drop `GIT_EDITOR`/`GIT_SEQUENCE_EDITOR` unless profile overrides. PTYs get a UTF-8 locale from macOS hints, inherited variables or `en_US.UTF-8`; never transcode echo. `COLORFGBG` reports only to enabled apps. Shared shortcuts precede xterm, terminal Ctrl+B stays local and WebKit's trailing IME Enter never writes `
`.
- Selection is lazy; context actions target the active tab, preserve selection and work for exited output. Copy/copy-as-HTML use the native clipboard plugin, never `navigator.clipboard`; Clear reuses the runtime escape sequence.
- Project commands read manifests on open, choose a declared manager/lockfile/npm and expose only portable scripts. Retry failed reads without changing the draft. Preview bodies; selection never runs them. One explicit launch belongs to one fresh root shell and never replays on remount/restart/retarget; only saved commands persist locally.
- Track submissions via xterm markers, never raw keys. OSC 133/633 exit codes outrank bounded output hints; teardown clears markers/timers. Resolve output paths from startup, reject escapes and send only edited previews to read-only Agent requests; never execute output.
- Register owner-targeted `pty:data:<owner>` and `pty:exit:<owner>` before opening. Preserve early output/exits during concurrent opens, then drop orphan data. Rust blocks on idle and flushes decoded UTF-8 by fixed deadline, size or EOF.
- Bound outstanding batches per PTY in `terminal.rs`. Only its owner acknowledges cumulative checkpoints. Defer acknowledgements during visible backlog, release on hide or detach, and wake on kill. Retry receipts without replaying output.
- `TerminalOutput` trims hidden and unmounted tails to the current profile. Visible writes drain in order, adapting to callback latency on Windows. Coalesce visible fits and wait on resize or drag end for valid geometry.
- Tab dragging stays within pin boundaries and flushes the last movement on release. Hiding keeps processes alive. Label running tab closure as process termination and exited tab closure as dismissal. TerminalPanel switches header tabs with arrows, Home and End. Enter and Space on a tab focus its terminal. Nested actions own their own keys.
- Drive-qualified trace locations retain spaces before workspace matching, including Python and JS frames.
- Claim a service launch once before opening its dedicated PTY. Never replay it as shell input. Reset ownership on retarget/restart. Only explicit local port probes may show listener metadata. Output hints and OS process IDs grant no termination rights. Stop through the owned terminal or [Go Live](./live-preview.md).

Disabling the [terminal](./settings.md) denies new sessions and restarts, including MCP requests. Keep existing sessions accessible until closed. Project changes release old sessions without opening replacements. Restore only bounded startup directories, pinned sides and selection (`memoryBudget.restoredTerminals`). Placeholders never mount xterm or start a PTY until the user requests a fresh shell. Never persist commands, services, output or process identity in the workspace session.
