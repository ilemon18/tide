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
  - src/components/SearchBar*
  - src/editor/[!m]*
  - src/editor/m[!a]*
  - src/lib/editorSession.ts
  - src/lib/fileDragState.ts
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
  - 编辑器
  - 标签
  - 保存
  - 格式化
---
# Editor, tabs and CodeMirror

Tabs own open/save/restore; panes own EditorViews; `stateCache` belongs to tabs. Markdown: [markdown.md](./markdown.md).

- Opening restores language/state/caret/scroll; failed reads keep the tab. Containment precedes symlink rejection for
  Quick Open, mentions and Markdown images. External tabs need an exact grant, omit project features and close on
  project switch. Save restores EOL, clears dirty only on success and uses a project root for untitled files; Save
  without formatting skips hooks/tidy passes. Changed disk baselines pause auto-save and require overwrite/reload.
- One clean unpinned preview may exist per pane; edit/pin/drag/split promotes it and close releases unused state.
  Running Agent tabs block every close path. Graph merges panes temporarily and reconciles layout on exit; Back/Forward
  includes pane/caret/scroll and uses the `memoryBudget` cap.
- One EditorView per pane swaps states through `stateCache`; never store views/states in general stores. Mirrors
  forward ChangeSets; gutter offsets, diff marks, blame and wrap survive swaps and rebuilds must not lose undo. Import
  links use bounded contained scanning and aliases. Blame hides on edits and rejects stale rows. Full-tier supported
  languages may heuristically dim unused imports; oversized, preview/large and non-ASCII cases stay untouched.
- Context actions target the selected tab, preserve selection and use the native clipboard so undo/mirrors/dirty
  state stay connected. Cmd+F never seeds selection. Changes preserve top line and horizontal offsets; Symbol Ruler
  and title symbols share outline caches.
- Full-tier supported languages use heuristic completion unless lightweight; preview/large omit it. Choosing a tool
  enables Manual formatting; Prettier uses a project/bundled copy and settings install formatters only. Apply only if
  the document still matches the snapshot. Alt-click adds carets and Alt-drag maps logical lines without selection.
  Auto-save defaults off and saves named writable tabs after idle, rechecking the switch. `selectionRegistry` rejects
  hidden/stale views and releases on teardown.
