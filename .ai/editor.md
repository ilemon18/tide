---
summary: Tabs, files, CodeMirror and formatting
scope:
  - .ai/editor.md
  - src/store/tabs.ts
  - src/store/tabNavigation.ts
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

Tabs own open/save/restore; panes own EditorViews; `stateCache` belongs to tabs. Markdown: [markdown.md](./markdown.md).

- Opening restores language/state/caret/scroll. Failed reads keep the tab. Containment precedes symlink rejection for Quick Open, mentions and Markdown images. External tabs need an exact grant, omit project features and close on project switch. Save restores EOL, clears dirty only on success and uses a project root for untitled files. Plain save skips formatting hooks.
- Disk changes pause auto-save. Compare cancels the pending overwrite and reads the current tab and disk on demand.
  Bound both inputs by `largeFileBytes` and `diffRows` in `memoryBudget.ts`. Require a choice for each block,
  with editor lines first for Both. Recheck draft ownership and disk text/metadata before applying. Set the
  reviewed disk baseline and EOL, preserve undo, and resume configured auto-save only for dirty ordinary files.
  Failed reads, cancellation and stale comparisons leave edits and overwrite protection intact.
- One clean unpinned preview may exist per pane; edit/pin/drag/split promotes it and close releases unused state. Back/Forward restore pane/caret/scroll within the `memoryBudget` cap.
- Agent chats stay out of Back/Forward history. While a chat is active, keep both controls visible and disable them and their commands. Returning to the same editor preserves both stacks. Opening a different file from chat records the prior editor position.
- Running Agent tabs block ordinary closes. Confirm [unsent work](./agent-storage.md) once per batch for final
  views only, before the file save prompt. Cancel or changed ownership preserves the batch. Close Unmodified
  skips chats with drafts or queued items in the store, menu and commands.
- Selection moves stay off forced parsing: the caret breadcrumb reuses the incremental syntax tree (`outlineFor(..., false)`), and inline blame rebuilds only when the head line changes. When inline blame is on, a file summary block above line 1 shows the latest author and time plus a hover list of distinct authors; it hides while an edited buffer awaits fresh blame.
- Definition and reference commands belong to the active project editor. Prefer the clicked member and live buffers.
  JS/TS navigation runs in a disposable worker over bounded snapshots (see `memoryBudget.ts` and `navigation.ts`).
  Use outline candidates or import bindings for fallback definitions. Label text references and partial results.
  Ignore obsolete requests after supersession, cancellation, pane, document or selection changes.
- One EditorView per pane swaps states via `stateCache`; views/states never live in general stores. Mirrors forward ChangeSets; gutter offsets, diff marks, blame and wrap survive swaps and rebuilds preserve undo. Import links use bounded contained scanning and aliases; blame hides on edits and rejects stale rows, while heuristics dim unused imports only for supported safe full-tier cases.
- Context actions target the selected tab, preserve selection and use the native clipboard so undo/mirrors/dirty state stay connected.
- Full-tier completions are heuristic unless lightweight; preview/large omit them. Choosing a formatter enables Manual; Prettier uses project/bundled copies and settings install formatters only. Apply only to an unchanged snapshot. Auto-save defaults off, saves named writable tabs after idle and rechecks the switch; `selectionRegistry` rejects hidden/stale views and cleans up on teardown.
- Keep tab activation separate from close and disk comparison in the accessibility tree.
- Persist ordered project tabs, pins, wrap and caret in the primary window after restore. Keep the active file within both caps. Opt-in recovery stores bounded whole unsaved project texts as untitled copies without write targets. Exclude external, read-only and diff tabs. Clear on save/discard and disable.
- Quick Open ranks window recents, open tabs and indexed favorites first, disables stale rows, debounces file searches for 200 ms and cancels superseded timers and scans. Completion, crumbs and symbol search share outlines by text, tree and language. Windows batches breadcrumb edits and applies caret moves immediately.
- Maximizing follows the active pane. Keep both panes mounted and preserve split geometry until restored.
- Resolve tab and file drops at release. Valid folder moves take priority over pane opens.
- Keep unsaved markers visible alongside close and disk-change controls. Tab search activates within its pane. TabBar handles unmodified arrows, Home and End on tab surfaces only. Child controls keep their keys and activation stays in the owning group.
- Save As rechecks the draft after the picker and before closing. Edits during a write keep the draft open.
- Keep Git gutter and ruler marks while rechecking the same file, mtime and dirty state. Never carry them across buffers.
