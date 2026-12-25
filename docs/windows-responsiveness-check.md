# Windows responsiveness check

Use this checklist whenever an interactive surface changes or is optimized on macOS. WKWebView and WebView2
have different scheduling, text measurement, scrolling and paint behavior; a smooth macOS run is not evidence
that Windows is smooth.

## Prepare a representative run

- Start the Tide development app from the project being checked, not a packaged build or a browser-only Vite
  page. Confirm the main process is this checkout's `src-tauri/target/debug/tide.exe` and WebView2 uses the
  separate `com.aitify.tide.dev` data directory. The title may remain `Tide` or include only the project name;
  it does not reliably distinguish Dev from the installed app. Leave installed Tide and unrelated dev sessions
  alone.
- Record the commit, Windows build, WebView2 version, CPU/RAM, locale, theme, window size, repository commit
  count and ref count. Keep the same app revision and a comparable repository snapshot when comparing with Mac.
- Use both a typical repository and a stress repository with thousands of local/remote refs and tags. Keep normal
  history pages, output caps and ref caps enabled; create synthetic refs in a disposable fixture only.
- Repeat each measurement at least three times. Report the median and slowest result with the workload; do not
  claim a percentage improvement from different machines, repositories or cold/warm states.

## Exercise the Graph

- Open Source Control and wait for the first commit row. Record Git ref enumeration, history query completion
  and first visible paint separately so Git latency is not confused with WebView rendering latency.
- Scroll continuously through the first page, the middle and appended pages, then reverse direction. Check for
  blank rows, delayed row content, dropped frames, delayed pointer response and UI thread tasks over 50 ms.
- Click several commits and confirm selected-row metadata appears immediately; files and commit body load without
  waiting on one another, then the diff starts as soon as its selected file is known. Measure time to first useful
  details and to all panels settled. Exercise search, branch/date filters, remote/tag visibility, paging, and
  resizing the graph columns.
- Keep the graph open while paging and repeating selection. Observe process memory and responsiveness; after
  closing/reopening or reclaiming an inactive view, confirm old reads and view state are released.

## Exercise terminals, editing and file changes

- Open terminals in two windows. Stream numbered lines with CJK text and emoji in one while typing in
  the other. Compare input latency, idle CPU and WebView2 long tasks. Check ordering through the last
  prompt and confirm output and exit events stay in their owning window.
- Hide the busy terminal, resize the window and return. Verify that the bounded tail replays once with
  intact characters and the grid fits. Start several shells together, including a test shell that prints a
  line and exits immediately. Check its output and exit state, then close and reopen during output.
- In a large TypeScript file, type continuously inside a method and move to another declaration. Observe
  breadcrumb updates during typing and immediately on navigation. Check completion and Quick Open symbols
  after edits and after closing the pane.
- Switch branches in a disposable fixture with many expanded folders. Include changed nested paths and
  similarly named siblings. Record time to settle, confirm the file tree and open editors reflect disk
  changes and check that unsaved edits stay intact.

## Diagnose before changing budgets

- Separate native Git process time from frontend layout/render time. Capture the ref count, commit count,
  viewport size and whether the run is cold or warm.
- Inspect work per input event: scroll handlers should not trigger React work when the virtual row range is
  unchanged; per-row calculations should not rescan all commits or refs; expensive style and date formatting
  should be reused across a stable row layout.
- Check WebView2 long tasks and frame gaps while scrolling. Aim to keep visible updates within a 16.7 ms frame
  at 60 Hz and investigate any task above 50 ms. Record measurements instead of inferring smoothness from a
  screenshot or a successful build.
- Improve repeated work, cancellation and paint scheduling before changing memory or page limits. Preserve
  established bounds, and do not lower them merely to make memory usage smaller if that harms the interaction.
- Add regression coverage for the invariant that failed in the representative workload, then rerun the same
  Windows scenario. Name the operating system and WebView2 version in acceptance notes; do not mark a check
  passed when it was not run on Windows.

## Recorded validation — 2026-12-10

- Ran the source Dev app from Tide checkout `83d29d6` (`src-tauri/target/debug/tide.exe`, Dev version
  `0.0.37`), with WebView2 data under `com.aitify.tide.dev`; the installed Tide app was left running.
- Machine: Windows 11 Pro build `26200`, WebView2 `158.0.4370.61`, Intel i5-13500H, 16 logical processors,
  15.5 GiB RAM, 150% display scale. The `ds-web` stress repository had about 32,404 commits and 7,496 refs;
  the Graph page contained 200 commits.
- Exercised commit selection, files and diff, list/tree and unified/split views, ref visibility, order and branch
  filters, search, paging, column resizing, and forward/reverse scrolling. The page remained interactive and
  virtualized rows did not show blanks during scrolling.
- Four commit-selection action plus first-capture samples took `314`, `485`, `417` and `324` ms (median
  `371` ms). These values include UI automation and screenshot/accessibility capture; they are not frame times.
  The selected commit's metadata was visible in each first capture. In three of the four checks, files and diff
  were populated in the follow-up capture about one second later. One selection took longer: files appeared by
  the capture at about 1.9 seconds while its diff was still pending, and a graph refresh overlapped the read.
  Selecting another commit then loaded the file list and diff without a hang. This separates the remaining
  on-demand Git detail wait from the graph's scroll/render path; the current run did not isolate Git process
  startup from repository I/O or establish a same-machine macOS comparison.
- Tide's process group (Tide plus six WebView2 processes) remained at seven processes. Working set/private
  bytes were `599.8/314.9 MiB` before repeated selection, `600.3/315.6 MiB` after two selections, and
  `609.0/325.5 MiB` after further selections; the Tide process itself stayed near `55.4 MiB` working set.
  After eight idle seconds the group settled to `539.9/313.7 MiB`, then `540.6/314.3 MiB`; Tide was `49.5 MiB`.
  This short run showed transient allocation settling and no process proliferation, but it is not long enough
  to rule out a gradual leak.
- Source checks already run for this change: `pnpm verify` passed; the frontend suite reported 1,465 tests
  passing across 151 files; Rust tests reported 302 passing. Windows GUI interaction was checked in this Dev
  run. No pre-change timing baseline or matching macOS run exists, so no percentage gain or parity claim is
  recorded.

## 2026-12-25 • 0.0.61 acceptance pending

The [compatibility report](windows-compatibility-check.md) covers source-level regressions.
No Windows host was available for this revision. No timings, memory figures or parity claims are recorded.
Collect matched before/after samples using the procedure above for Graph, indexing, typing, terminal output,
long Agent histories and multi-window sleep/resume. Record median and worst latency, long tasks, dropped
frames, process and handle counts, and private bytes before load, at peak and after idle/close.
