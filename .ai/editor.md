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

## Ownership

Tabs own open/save/restore; CodeMirror views belong to panes and `stateCache` to tabs. EditorHost selects tab
kinds. Markdown: [markdown.md](./markdown.md); `src/editor/markdownDocs.ts` belongs there, so this scope
excludes it.

## Open, save and restore

- Open reads text, initializes size/language, applies state and restores scroll memory. Failed reads keep the
  tab. Quick Open owns one centred reveal instead of the ordinary tree reveal.
- File commands reject final-component symlinks for Quick Open, Agent mentions and Markdown images; containment
  runs before the symlink error.
- Save restores `eol`, clears dirty only on success and uses project tab size for fallback. The explicit
  “save without formatting” action skips both format-on-save and save-time whitespace/final-newline tidying.
  Untitled Save As uses a project root; external files use an exact file grant.
- A dirty file or diff whose disk baseline changed becomes `diskChanged`, pauses auto-save and requires
  explicit overwrite confirmation. Reload from disk clears it; a diff reloads from current disk state.
- External tabs skip tree/root switching, blame, conflicts, import links and search but keep editing,
  auto-save, format and images. Project switches close them. Restore cursors only within one project;
  virtual/chat tabs never persist layout.

## Tabs and panes

- Project returns from Git Graph to the saved tab if live, else the newest ordinary project file.
  Only files/images can be external. Diff, image and graph have no EditorState. Chat history follows
  [agent-storage.md](./agent-storage.md).
- One clean unpinned temporary tab per pane. Edit/pin/drag/split/preserve promotes it. Replacement skips
  closed history and releases unreferenced caches. Empty splits collapse to one primary. Running Agent
  tabs block all close paths.
- Graph temporarily merges panes. On exit reconcile saved membership, active tabs, Markdown previews,
  focus, orientation and ratio with live tabs. Explicit selection wins. Never split a graph.
- Primary strip Back/Forward stores pane, caret and scroll per switch or jump (Quick Open counts once).
  New jumps clear Forward. `tabNavigation.ts` follows `budget.navigationEntries()`. Follow renames, drop
  closed/deleted targets, ignore stale reads, reopen only replaced project text previews. Clear on workspace close.
- `EditorArea` keeps the primary view mounted across split/graph changes. Each rounded card puts tabs
  above a 28px header for project files only. The canvas-gap splitter never wraps or remounts views.

## CodeMirror

- One EditorView per pane; `stateCache` swaps via `setState`, and `editor/mirror.ts` forwards split ChangeSets.
  Never store views or states in zustand.
- Line-number gutters keep a fixed left offset while long lines scroll horizontally; they never pan with code.
- `store/diffMarks` caches disk patches per root+rel; `editor/diffGutter` draws changed-line bars and reapplies
  after swaps. Dirty gutter blame reads the buffer.
- `editor/blame` draws one current-line widget. Edits hide it and line changes cancel pending work; versioned
  results reject stale rows. Project files only; dirty rows inherit none. Alt events pass through.
- Cmd/Ctrl-click resolves imports and identifier chains with bounded cached scanning. Import-link decorations
  cover one viewport window plus look-ahead, reused until scrolling leaves that coverage. Import paths use
  project `tsconfig`/`jsconfig` aliases (including `extends` and `references`), then the nearest workspace
  `node_modules` entry (`exports`, `module`, `main`, `types`); resolution stays workspace-contained and
  dependency opens skip the hidden-tree reveal. Theme, font, blame and wrap use Compartments; rebuilding one
  discards undo.
- Full-tier JS/TS/JSX/TSX, Python, Rust and Java states dim unused import bindings via
  `editor/unusedImports.ts`: `importBindings` reads the language tree, the usage scan skips whole import
  statements, and only the binding name gets `.cm-unused-import` with a `data-tip` hint. Documents over 256K,
  large/preview tiers and non-ASCII bindings stay untouched. `dimUnusedImports` toggles it live without
  redundant rebuilds. Rescans coalesce: documents up to 32K rescan synchronously, larger ones remap marks
  while typing and rescan after a 120ms pause; unchanged results skip the repaint. Heuristic only: comments,
  strings and property keys count as use; nothing is type-checked or removed.
- Editor and file-tab context menus target the selected file tab for favorites, regular save, save without
  formatting and save-and-format. The editor menu adds clipboard edits, path copies, reveal, format and
  references. Preserve a selection when the click lands inside it; otherwise move the caret. Paste reads the
  Tauri native clipboard, skipping WKWebView's extra paste confirmation, and edits through the mounted view so
  dirty state, mirrors and undo stay connected. External file grants cannot copy a relative path.
- Cmd+F never seeds from selection; confirmed jumps center the match. Rainbow brackets color grammar pairs in
  full-tier states with bounded viewport work, cached for the visible range plus look-ahead and a Compartment
  toggle. Git worktree locks use `gitEditCompartment`, reapplied after swaps and released on failure.
- The right-edge `SymbolRuler` draws structure ticks from the same `outlineFor` cache as the Structure panel
  (top-level plus two member levels, capped) and find hits from the pane's live `SearchQuery`, poking
  `searchMarks` because a query dispatch is not a document change. Ticks activate the pane and tab before
  `jumpToLine`. Preview tabs show no editor or ruler. The 8px column sits at `right: 12px`, between the 10px
  scrollbar/diff strip and the conflict ruler (`right: 21px`). `symbolRuler` (Editor → Display, on by default)
  mounts the ruler live; off removes its outline and find work.
- The title-bar symbol path reuses `outlineFor` and hits symbols with `symbolPathAt` at the active pane's
  primary caret, so several declarations on one line resolve independently. It follows selection and document
  changes only: top-level symbols and one member level, never function/method bodies or locals; pointer
  movement and scrolling never re-resolve it. Each pane keeps its path in `useCursorSymbol.byGroup`; a crumb
  activates the pane/tab through `jumpToLine`, and the path survives blur so crumbs stay clickable.
  `TitleBreadcrumbs` folds middle path and symbol crumbs when space shrinks, keeping the file name and
  innermost symbols. Preview, external, diff, image, welcome and settings tabs never mount the extension.

## Scroll position

- Tab changes, batch edits and reloads preserve the top visible line (1-based), within-line offset and
  horizontal offset. Use pixels only before measurement. Session and LRU restores without scroll memory
  reveal the saved caret. Background rebuilds use the tab store's caret.
- Whole-document replacements including formatting and whitespace cleanup map every selection by line
  and column. Restore the anchor and `scrollLeft` immediately for mounted views or on remount.
- Find wraps `@codemirror/search` replaceAll in a scroll snapshot mapped through changes. Replace-next
  scrolls to the next match.

## Completion and formatting

- Full-tier JS/TS/TSX, Python, Rust, Go, Java and C/C++ use `smartComplete` unless lightweight; other modes use
  words; large/preview omit completion. Completion is heuristic only: no type checking, definitions or
  rename.
- `formatMode`/`formatTool`: choosing a tool while Off enables Manual. Prettier uses a runnable project copy or
  bundled version; system tools label version/source. Settings installs rustfmt/Black only, never runtimes.
  stdin -> stdout; empty output errors. Apply formatting only when the document matches the snapshot.

## Alt cursors and selection

- Alt-click accumulates empty carets. Alt-drag maps each dragged logical line to its start, own end or matching
  visual column; short lines clamp to the end. It never selects text. Releasing Alt retains carets; a plain
  click returns to one caret.
- Automatic save defaults off. Input-idle debounce saves named writable file tabs only; untitled buffers stay
  excluded and queued writes recheck the switch.
- `selectionRegistry` snapshots by group, rejecting hidden/stale views. Ranges are ordered, nonempty, one-based
  and end-exclusive UTF-16. Toolbar actions keep selection and include dirty text. Unregister on teardown.
  Gate: [checks.md](./checks.md).
