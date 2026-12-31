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
# Editor

Tabs own I/O, restore and `stateCache`. One EditorView/pane on first tab, outside general stores. Lazy Settings/Diff. Budget at creation/clean save. Protect both panes, pins, dirty buffers and mirrors.

## Recovery

- Reveal binary/oversize in OS only on explicit current opens (`commands/fs.rs` `MAX_READ_BYTES`), never replay. Preserve other errors. Check containment before rejecting symlinks in Quick Open, mentions and [Markdown](./markdown.md) images. External tabs need exact grants, omit project features, close on switch.
- Restore the authorized project in any window on launch and switch. Read metadata alongside tree expansion, publish together preserving newer tabs/focus. Recover both pane orders, selections, orientation, ratio, mirrors, reading positions, pins, wrap and caret from successfully reopened tabs. Collapse missing panes. Keep visible files under `editorSession.ts` and `memoryBudget.restoredTabs` caps. Ignore stale root lifetimes. External tabs stay primary-only and outside project records.
- Scope scratch copies to the current root. Migrate legacy unscoped drafts on ordinary primary startup only. Discard deletes the corresponding copies. Never silently close work beyond `untitledDrafts.ts` limits.
- Opt-in recovery captures bounded whole dirty project texts except external/read-only/diff. Reuse unchanged snapshots across adjacent checkpoints only. Clear on save/discard/disable. Separate project history (`timeline.rs` limits) opt-in, local outside project, exclude ignored/private paths, authorize root-relative Git versions. Both restore untitled copies only, preserving files/index/drafts.
- Save preserves EOL, serializes per snapshot per save, clears dirty only on success. No plain-save format. Untitled needs project root. Recheck Save As after picker and before close. Keep mid-write edits.
- Watch whole segments both ways, forced exact. Bound metadata batches, visible first. Report dirty conflicts once. Probe touched diffs missing from status only. Reload confirmed tab/document when ready, retain post-replace edits.
- Auto-save off initially. Recheck after idle for named writable tabs. Disk conflicts pause. Compare cancels overwrite (`memoryBudget.ts` `largeFileBytes`/`diffRows`). Decide each block, editor first for Both. Recheck draft owner and disk text/metadata. Adopt reviewed baseline/EOL with undo, resume dirty ordinary files only. Stale/cancel/error retains edits/protection.
- Aggregate running chats for open menus only. Recheck and block ordinary running-chat close. Confirm last-view [unsent work](./agent-storage.md) once before file prompts. Cancel/owner change preserves batch. Close Unmodified skips drafts/queues everywhere.

## Navigation

- Untitled tabs and Save As share the lowest free ordinal across panes. Omit the first suffix. Keep open names stable and editor IDs unique.
- Pane-local search/activation/creation. Accessible New File on overflow, separate activate/close/compare and dirty marks. TabBar arrows/Home/End on tabs only. One clean unpinned preview/pane. Edit/pin/drag/split promotes. Selection cancels slow previews without blocking history/other panes.
- Close frees unused state, picks next survivor then left, keeps graph return. Disable empty bulk close. Maximize active pane preserving mounts/sizes. Resolve drops on release, folder moves first. Bounded Back/Forward restores pane/caret/scroll. Disable in chats preserving stacks, record prior position on return to files.
- Search Everywhere seeds short single-line project selections. All uses local defaults/recent commands, alone consumes `>`/`@`/`#`. Empty Backspace resets scope. Retain query and selected identity. Current-file symbols, authorized sources, respect Git/history switches. Bound/debounce reads, isolate sidebar scans, reject stale replies. Shorten duplicate parents only visually. Highlight visible hits only.
- Quick Open prioritizes window recents/open tabs/indexed favorites. Include unindexed tabs once. Reveal active hit only. Fuzzy rank without highlight collection. Disable stale rows, retry errors. Index-scaled delay (`quickOpenSearch.ts`). Cancel superseded scans/timers.
- Share outlines by text/tree/language for completion/crumbs/symbols. Batch crumbs on Windows or above `cursorSymbol.ts` `SYNC_EDIT_CHARS`, caret immediate. Reuse overlapping guides only on same document or mapped edits preserving indentation/line boundaries.
- Definitions/references favor clicked members/live project buffers. Disposable JS/TS worker (`navigation.ts`, `memoryBudget`), fallback outlines/imports. Label textual/partial hits. Reject cancelled/superseded/stale pane/document/selection.

## State and tools

- Register syntax packs such as Lua in `languages.ts` for editor, status labels and diffs. Match extensions case-insensitively, load lazily, cache by language key and fall back to plain text.
- Mirror ChangeSets. Retain gutter offsets/marks/blame/wrap on swap, undo on rebuild. Match Git marks to buffer/mtime/dirtiness. Native clipboard respects selected tabs/selection/undo/mirrors/dirtiness. `selectionRegistry` rejects stale/hidden views and cleans up.
- Reuse `outlineFor(..., false)` on caret moves. Immediate available line blame, latest author/time and distinct authors on hover. Cache per result/locale. Pause hidden clocks, refresh on return. Hide stale/edited blame.
- Bound and contain aliased imports. Dim unused only in safe full tier. Heuristic completion full non-lightweight only. Formatter choice enables Manual, Settings only installs. Project/bundled Prettier on unchanged snapshots.
- Project tools default off, independent of navigation/terminal/verification. Problems needs language services. Installed servers for supported active project buffers only. Reject stale replies and escaping edits. Preview and recheck writable buffers. Separate first diagnostics/recent Agent filters.
- Project symbols, implementations and call chains use the active server. Keep returned file URIs within the project (`dev/protocol.ts`). Resolve edit-only refactors for the selection and show original and replacement text before applying. Never execute server commands.
- Scratch files share untitled draft ownership and limits. Data previews use bounded buffer snapshots (`dev/Viewer.tsx`, `dev/table.ts`), preserve JSON literals and never write. Log filters cover the displayed disk page only. Stop polling on close and skip hidden windows.
- Explicit Tests/Run, device-local profiles. Reports are data. Restrict reruns, review redacted output before repair drafts, never auto-send. Bound queues/output (`dev_tools.rs`, `RunPanel.tsx`). Reap window/root/launch processes on disable/close/exit.
