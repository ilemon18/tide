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

## Ownership and output

- Rust owns PTY lifetime. The frontend sends input, resize and close; `pty:data` and `pty:exit` are protocol
  events. Last workspace reference, window destruction, app exit and terminal close reap in Rust.
- Hidden terminals stay alive but pause parsing/writes and retain only a bounded tail; never write while
  hidden. Visible writes use bounded frames and replay the tail on activation without recreating xterm.
  Trimming never splits surrogate pairs. Limits come from `memoryBudget`/settings at use time.
- Header controls create, maximize, hide and kill. Hide collapses the panel through `view.panel`; shells,
  PTY ids and xterm views survive. Only tab close or the trash button ends a process.
- A submitted command followed by quiet output requests one repository reconciliation. Exit flushes it;
  teardown/retarget clears it. Rootless terminals skip it.

## Locale, color and fonts

- Spawned shells drop inherited `GIT_EDITOR` and `GIT_SEQUENCE_EDITOR`. A launcher-provided `true` would make
  `git rebase -i` return with an untouched todo list. Overrides in the user's shell profile still win.
- PTY children need a UTF-8 locale; under `C`, zsh echoes multibyte input as escape bytes. Never transcode
  input to "fix" echo. `utf8_locale()` prefers macOS `AppleLocale`, then inherited UTF-8 locale variables,
  then `en_US.UTF-8`; normalize to `<tag>.UTF-8` and set `LANG` plus `LC_CTYPE` on Unix. Git parsing's
  `LC_ALL=C` is unrelated.
- `pty_open` receives the palette side and sets `COLORFGBG` at spawn so TUIs choose a matching theme. A
  running app keeps its choice until restarted.
- xterm answers OSC color queries but not DEC mode 2031. The view tracks that mode and reports palette changes
  only while enabled; unsolicited reports would become shell input. Hold reports while parsing is paused.
- Terminal weight and italic are independent of code/UI styling. `fonts.ts` maps xterm families to intrinsic
  oblique faces; bold weight is derived and capped. Derived fonts keep source/checksum/license records and are
  generated only during development. Styling never recreates PTYs.

## Keyboard and IME

- App shortcuts use the shared configurable dispatcher before xterm. Recording captures before PTY input.
  [runtime.md](./runtime.md) owns conflicts and persistence.
- Printable punctuation with macOS Cmd or Windows/Linux Ctrl+Shift is forwarded after app shortcuts.
- macOS Cmd+/ sends ASCII `?` on physical keydown, including Chinese IME, before browser/xterm handling.
- WebKit may emit `compositionend` before the candidate-confirming Enter. Swallow that first plain Enter
  briefly, then let the next submit; Enter during composition stays with the IME and never writes `\r`.

## Layout and tabs

- Maximize fills the editor region including the tab bar; the navigation card stays. Normal measurement uses
  `ResizeObserver`, subtracts the eight-pixel shell gutter and keeps the minimum height without deriving from a
  window offset; maximized uses the full region and overlays the splitter on the card edge so dragging down still
  restores. Maximize is window memory; restore keeps the normal height. Resize coalesces one trailing PTY resize
  and skips an identical grid.
- A blank-strip double-click opens one terminal; controls and tabs do not forward it. Ordinals restart at 1,
  titles stay stable, and IDs are UUIDs. Context menus close current/others/left/right/all/exited; bulk close
  preserves pinned tabs except close-all, which ends every PTY.
- Left/right pins partition the strip; drag reorders only within a partition. Activation, pinning and
  reordering preserve PTY identity and resident views. Gestures release listeners and selection locks. Close
  controls stay visible on every unpinned tab, not only on hover.

## Selection and context menu

- `TerminalView` exposes a lazy selected-text reader; selection changes publish availability without copying
  output. Context actions target the active tab and preserve selection. Exited terminals still expose visible
  selected output. Snapshot metadata labels startup root/relative path, not shell cwd; unregister on teardown.
- Tab pills and shell body have separate menus. Shell actions are add-to-Agent, copy, copy as HTML, select all,
  paste, clear and kill; add-to-Agent appears only while Agent is enabled. Actions dispatch through
  `terminalActions` and stay inert without a mounted view.
- Copy/copy-as-HTML require selection; right-click never replaces selection. Copy as HTML uses xterm
  serialization and passes plain text as the alternative flavour. Clipboard I/O uses the native clipboard
  plugin, never `navigator.clipboard` under WKWebView.
- Kill ends the PTY but keeps the exited tab; tab close removes it. Clear reuses the runtime command's escape
  sequence and shows the user's binding.

## Project commands and diagnostics

- Read the root package manifest only when opening commands. Prefer a supported declared manager, then
  lockfiles, then npm. Only portable script names form commands. Show the body for review. Picking a script
  or bookmark never runs it. An explicit single-line launch belongs to one fresh root shell. Remount, restart
  and retarget must never replay it. Only explicitly saved commands go to local device storage in plain text.
- Track submissions with xterm markers, never raw keystrokes. OSC 133/633 exit codes take precedence over
  error hints from a bounded visible output tail after idle. Clear markers and timers on teardown. Limits
  live in `memoryBudget.ts`. Keep the viewer and file links usable without Agent. Resolve locations relative
  to the startup directory and reject paths outside the project. Only the edited preview enters an explicit
  [read-only request](./agent.md). Never execute output as a command.

## Change map

Gate: [checks.md](./checks.md).
