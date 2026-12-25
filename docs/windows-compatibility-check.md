# Windows compatibility report and acceptance checklist

## 0.0.61 • 2026-12-25 • base df8b5e4 plus working changes

Host macOS (Darwin 25.3.0, x86_64). Windows desktop, WebView2 version, DPI, native performance
and Linux runtime results are unavailable. Every unchecked item below remains unverified.
The historical 0.0.37 run covers a different revision.

### Automated results

- macOS passed all six verify checks, icon and overlay guards, 42 Node script tests,
  437 native Rust tests and 2,129 frontend tests across 202 files. Nonblocking warnings include
  glossary references, documentation size and unused Rust items.
- Windows x64 MSVC passed `cargo check --manifest-path src-tauri/Cargo.toml --target x86_64-pc-windows-msvc --tests`
  with 29 warnings after supplying llvm-rc 15.0.7 temporarily on PATH. This checks types and conditional
  compilation. Windows tests were not executed, linked or packaged.
- No native acceptance run, external provider calls or installer actions were performed.

### Reproduced in automated tests

| Priority | Reproduction | Expected after repair | Coverage |
|---|---|---|---|
| P0 | Edit an untitled buffer while Save As writes an older snapshot | Keep newer draft dirty and cancel close. Disk may contain the earlier snapshot | tabs.test.ts |
| P1 | Open c:/Work/Src/File.ts under C:/Work or mix ordinary and extended drive/UNC prefixes | Preserve selected spelling below the root, reject parent traversal | paths.test.ts |
| P1 | Open C:/Work/ui/test.ts with both //?/C:/Work and C:/Work/ui loaded | Open, save and show favorites under the deepest matching project | fileOpen.test.ts, favoriteFiles.test.ts |
| P1 | Deliver a new scale before the startup read resolves, then move between fractional scales | Latest DPR and aligned splitter persist | displayScale.test.ts |
| P1 | Type AltGr+Q with Ctrl+Alt reported | Leave text to the layout, preserve ordinary Ctrl+Alt | shortcuts.test.ts |
| P1 | Parse a drive path with spaces in Python and JS traces from a nested shell | Keep the full in-project location and ignore other drives | terminalTools.test.ts |

Directory spelling stays case-sensitive to avoid redirecting writes between distinct folders.
Check case-only aliases on both default and case-sensitive Windows volumes. Native authorization remains required.

## Native run sheet

Use a disposable checkout and fixture repository, isolated local bare remote and test credentials.
Run pnpm acceptance:dev on Windows. This cleans prior local outputs and installers.
Confirm target/debug/tide.exe under src-tauri and com.aitify.tide.dev. Keep installed Tide untouched.
Record revision and dirty changes, OS build, WebView2 version, CPU/RAM, locale, theme, monitor sizes,
scale, shell and Git version. For each row log environment, steps, observed outcome, evidence and retest.
Use pass, fail, blocked or unrun. Never mark a row passed from a build alone.

- [ ] Windows 11 x64 primary and Windows 10 x64 supplemental, standard user, English and Chinese profiles.
- [ ] Exercise 100/125/150/175/200 percent at available 1366×768, 1080p, 1440p and 4K resolutions.
  Move between unlike displays. Check 780×480 minimum, 1320×840 default, maximized and snapped layouts.
- [ ] Check first paint, drag, double click, resize, taskbar clearance, minimize/restore, focus and close.
  Verify controls never overlap in split editor, hidden navigation, history and maximized terminal.
- [ ] Check six locales, light/dark/system and built-in themes, high contrast, focus ring, CJK baseline,
  fallback fonts, icons, hairlines, scrollbars, clipping, translucent surfaces and keyboard navigation.
  Repeat normal, empty, loading, failure, long text and narrow states for each applicable surface below.

## Workflows

- [ ] Welcome, recent projects, activity rail, favorites, tree, drag/drop and Explorer reveal. Try drive roots,
  mixed separators, Chinese, spaces, ampersands, long paths, UNC, junctions and symlinks. Check outside-root denial.
- [ ] Create, copy, move, case-only rename and trash. Try reserved names, locked/read-only files and permission
  failures. Verify original bytes, dirty buffers, retry and cancellation. Switch branches with external edits.
- [ ] Editor tabs, splits, pinning, undo/redo, autosave, save as, crash recovery, clipboard, CRLF/LF, UTF-8 BOM,
  IME composition, completion, formatting, symbols, breadcrumbs, regex search/replace and Markdown local images.
- [ ] PowerShell 5/7, CMD and configured Git Bash/WSL. Check PATH, PATHEXT, exe/cmd/bat, missing tools,
  UTF-8/emoji, ANSI, paste, Ctrl+C interrupt, selection, resize, hidden replay, immediate exit and process cleanup.
- [ ] Git init/clone, stage, partial changes, commit, local push/fetch/pull, branches, merge/rebase conflicts,
  stash, tags, restore, autocrlf variations, case changes, Graph paging/filters, split/unified diff and cancellation.
- [ ] Authorized test providers only. Check detection, stream, links, drops, questions, plan, approvals, queue,
  interruption, retry, review/undo, taskbar attention, task center, history, unsent drafts and shutdown.
- [ ] Settings sync, shortcut conflicts/reset, backup export/import/schedule, credential errors, browser navigation,
  preview port contention and cleanup. Exercise update failure, cancel and restart recovery with test data.
- [ ] Status bar, toasts, menus and stacked dialogs. Verify Escape, focus return and visible primary actions.
  Repeat two-window project ownership, failed save, quit, relaunch, sleep/wake and resource cleanup.
- [ ] Repeat shared workflows on macOS and run Linux CI tests. Installer and signing require separate release approval.

Follow [responsiveness measurements](windows-responsiveness-check.md) for performance sign-off.
