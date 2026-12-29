---
summary: Tabs, files, CodeMirror and formatting
scope:
  - src/dev/**
  - src-tauri/src/dev_tools.rs
  - src/components/TimelineDialog*.tsx
  - src-tauri/src/commands/timeline.rs
  - .ai/editor.md
  - src/store/tabs.ts
  - src/store/tabNavigation.ts
  - src/components/useEverywhereResults.ts
  - src/components/Overlays*.tsx
  - src/store/tabs.test.ts
  - src/store/diffMarks.ts
  - src/store/diffMarks.test.ts
  - src/components/EditorHost.tsx
  - src/components/EditorArea.tsx
  - src/components/EditorArea.test.tsx
  - src/components/TabBar.tsx
  - src/components/TabBar.test.tsx
  - src/components/DiskComparisonDialog*.tsx
  - src/lib/diskComparison*.ts
  - src/components/SearchBar*
  - src/editor/[!m]*
  - src/editor/m[!a]*
  - src/lib/editorSession*.ts
  - src/lib/editorRecovery*.ts
  - src/lib/quickOpenSearch*.ts
  - src/lib/fileDragState*.ts
  - src/lib/groupDrop.ts
  - src/components/FileDragGhost.tsx
  - src/lib/fileOpen*.ts
  - src/lib/untitledDrafts.ts
  - src/lib/externalTabs.ts
  - src/lib/externalTabs.test.ts
  - src/lib/tabTitle.ts
  - src/lib/diffMarks.ts
  - src/lib/diffMarks.test.ts
  - src/components/EditorContextActions*.tsx
  - src/components/EditorContextMenu*.tsx
  - src/components/SymbolRuler*
  - src/components/TitleBreadcrumbs*.tsx
  - src/editor/cursorSymbol*.ts
  - src/store/cursorSymbol*.ts
  - src/lib/formatters.ts
  - src/lib/formatting.ts
  - src/lib/formatterActions.ts
  - src-tauri/src/commands/format.rs
keywords:
  - editor
  - tab
  - codemirror
  - formatting
  - save
  - disk
  - 外部修改
  - 编辑器
  - 标签
  - 保存
  - 格式化
---
# Editor, tabs and CodeMirror

Tabs own open/save/restore and `stateCache`. Each pane mounts one EditorView on its first tab. Lazy-load Settings and Diff. Keep views/states out of general stores. Apply editor budgets on creation and after a save clears dirty state. Protect both panes, pinned tabs and unsaved buffers, including their mirrors. See [Markdown](./markdown.md).

## Files and recovery

- Explicit opens reveal binary files and files over `MAX_READ_BYTES` in `commands/fs.rs` in the system file manager. Skip reveal on quiet opens, history replay and stale requests. Preserve other read errors.
- Restore language, state, caret and scroll. Keep tabs on failed reads. Check containment before rejecting symlinks for Quick Open, mentions and Markdown images. External tabs require exact grants, omit project features and close on project switch. Overlap reads within `memoryBudget.restoreConcurrency`, activate in saved order.
- Overlap tab metadata reads with tree expansion. Publish once after both, retaining newer tabs and focus. Restore project tabs only for the initial snapshot's matching root. After restore, main persists order, pins, wrap and caret. Keep active file within both caps. Opt-in recovery reuses unchanged document snapshots only across adjacent checkpoints and saves bounded whole unsaved project texts as untitled copies without write targets. Exclude external, read-only and diff tabs. Clear on save/discard/disable.
- Reuse serialized text only for the same document snapshot within a save. Preserve EOL. Clear dirty only on success. Use a project root for untitled saves. Plain save skips formatting. Save As rechecks after picker and before close. Keep edits during writes open.
- Watcher refresh matches whole path segments in both directions. Forced refresh targets exact paths. Bound concurrent metadata reads, prioritize visible tabs within each batch and report dirty conflicts once. Only probe touched diffs absent from Git status.
- Manual reload replaces only the confirmed tab and document. A reload after search replacement preserves new edits and pauses auto-save on conflict. Keep the original state until the replacement is ready.
- Auto-save defaults off. Recheck enabled after idle on named writable tabs. Disk changes pause it. Compare cancels overwrite and reads current buffer/disk within `memoryBudget.ts` limits `largeFileBytes` and `diffRows`. Require each block choice, editor first for Both. Recheck draft ownership and disk text/metadata before apply. Adopt reviewed baseline/EOL, preserve undo and resume only for dirty ordinary files. Failure, cancellation or stale comparisons retain edits and overwrite protection.
- Track running chats per tab, aggregate only for open menus and recheck on close. Block ordinary close of running chats. Confirm final-view [unsent work](./agent-storage.md) once per batch before file prompts. Cancellation or ownership changes preserve the batch. Close Unmodified skips drafts/queues across store, menus and commands.

## Panes and navigation

- One clean unpinned preview per pane. Edit/pin/drag/split promotes it. Tab selection cancels slow previews without blocking history. Independent pane opens can overlap. Close releases unused state and selects the next surviving neighbour, falling back left. Preserve graph return targets. Disable empty bulk close actions. Maximize the active pane, retaining both mounts and split sizes. Resolve drops on release, preferring valid folder moves.
- Keep activation, close and disk comparison accessible separately. Show unsaved markers beside controls. Tab search, activation and new files stay in pane. Keep New File visible when tabs overflow. TabBar owns plain arrows/Home/End only on tabs. Children keep their keys.
- Bounded Back/Forward restores pane/caret/scroll. Exclude chats and disable commands and visible controls there. Returning preserves stacks. Switching files from chat records the prior position.
- Search Everywhere keeps the query across scopes and selection by result identity. Use current-file symbols and authorized project sources. Debounce bounded reads, isolate text scans from the sidebar, cancel superseded work and ignore stale replies. Hide disabled Git and chat history sources. Empty All uses local defaults and recent commands. Seed from a short single-line project selection. Only All consumes typed `>`, `@` and `#` prefixes. Backspace in an empty category returns to All. Keep full paths for actions and tooltips, shorten duplicate parent labels and highlight only displayed matches.
- Quick Open prioritizes window recents, open tabs and indexed favorites. Include unindexed open files once. Reveal only the file that became active. Score candidates without collecting highlight positions. Preserve fuzzy ranking and disable stale rows. Scale search delay by index size per `quickOpenSearch.ts` and cancel superseded timers/scans. Completion, crumbs and symbol search share outlines by text/tree/language. Batch breadcrumb edits on Windows and above `SYNC_EDIT_CHARS` in `cursorSymbol.ts`. Keep explicit caret moves immediate. Reuse indent guides only for overlapping visible lines of the same document or mapped edits that preserve indentation and line boundaries.
- Active project definitions/references prefer clicked members and live buffers. `navigation.ts` uses a disposable JS/TS worker with `memoryBudget` snapshots. Fall back to outlines/import bindings. Label textual and partial results. Reject cancelled, superseded or stale pane/document/selection requests.

## Editor state

- Mirrors forward ChangeSets. Preserve gutter offsets, marks, blame and wrap across swaps and undo across rebuilds. Keep Git gutter/ruler marks only for matching buffer, mtime and dirty state. Native clipboard actions target selected tabs and preserve selection, undo, mirrors and dirty tracking. `selectionRegistry` rejects hidden/stale views and cleans up.
- Caret moves reuse `outlineFor(..., false)` and show available inline blame immediately when the head line changes. File blame shows latest author/time and distinct authors on hover. Share author summaries by result and locale. Pause hidden clocks and refresh on return. Hide on edits until fresh. Reject stale rows.
- Bound and contain import scans with aliases. Dim unused imports only in safe supported full-tier cases. Heuristic completions require full tier outside lightweight. Choosing a formatter enables Manual. Settings install formatters only. Use project/bundled Prettier and apply to unchanged snapshots only.
- Local history is project opt-in, separate from unsaved recovery. Restore only into an untitled copy. Preserve the original file, index and current draft. Keep local text outside the project, honor exclusions, skip ignored and private paths, and resolve Git versions relative to the authorized root. Retention and capture limits live in `timeline.rs`.

## Project tools

- Keep language services, Problems, Tests and Run configurations local to the project and off until opted in. Problems requires language services. Keep existing editor navigation, terminal and verification independent.
- Launch installed servers only for supported active project buffers. Reject stale replies and out-of-root edits. Preview text edits and recheck every writable buffer before applying. First diagnostics and recent Agent file scope are separate filters.
- Tests and profiles require an explicit run. Treat reports as data, constrain rerun filters, and review redacted output before adding a repair draft. Never send automatically. Profiles stay on the device. Bound queues and output in `dev_tools.rs` and `RunPanel.tsx`. Scope processes to window, root and launch, reap on disable, project close and exit.
