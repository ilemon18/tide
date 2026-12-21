---
summary: PTY output, keyboard, IME and geometry
scope:
  - .ai/terminal.md
  - src/components/TerminalView.tsx
  - src/components/TerminalPanel.tsx
  - src/components/TerminalPanel.test.tsx
  - src/components/TerminalTools*.tsx
  - src/lib/terminalTools*.ts
  - src/lib/projectShortcuts*.ts
  - src/lib/terminalLayout*.ts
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

Rust owns PTY lifetime and reaping on last project reference, close, destruction or exit. The frontend sends
input/resize/close and consumes events. Hidden terminals pause parsing/writes and retain only a bounded tail without
splitting surrogate pairs; activation replays it without recreating xterm. Limits live in `memoryBudget`/settings.

- Header controls create/maximize/hide/kill. Hide keeps shells/ids/views; only tab close or kill ends the process. A
  submitted command plus quiet output requests one repo reconciliation; exit flushes and teardown clears it.
- Spawned shells drop `GIT_EDITOR`/`GIT_SEQUENCE_EDITOR` unless profile overrides. PTYs get a UTF-8 locale from
  macOS hints, inherited variables or `en_US.UTF-8`; never transcode input for echo. `COLORFGBG` uses the palette
  side and reports only to enabled apps. Shared shortcuts precede xterm, terminal Ctrl+B stays local and WebKit's
  trailing IME Enter is swallowed without writing `\r`.
- Maximize fills the editor region while restore keeps height; resize skips identical grids. UUID tabs survive
  pin/drag partitions; bulk close keeps pinned tabs except close-all. Gestures release listeners.
- Selection is lazy; context actions target the active tab, preserve selection and work for exited output. Copy and
  copy-as-HTML require selection and use the native clipboard plugin, never `navigator.clipboard`; Clear reuses the
  runtime escape sequence.
- Project commands read the manifest on open, choose a declared manager/lockfile/npm and expose only portable
  scripts. Preview bodies; selection never runs them. One explicit launch belongs to one fresh root shell and never
  replays on remount/restart/retarget. Only saved commands persist locally.
- Track submissions with xterm markers, never raw keys. OSC 133/633 exit codes outrank bounded output hints; clear
  markers/timers on teardown. Resolve output paths from startup, reject escapes and send only edited previews to a
  read-only Agent request. Never execute output.
