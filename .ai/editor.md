---
summary: Tabs, files, CodeMirror and formatting
scope:
  - .ai/editor.md
  - src/store/tabs.ts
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
  tab. Quick Open suppresses the ordinary tree reveal and owns one centred reveal instead.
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

- Activity-bar Project opens the newest ordinary project file; diff/comparison tabs are skipped. Chat history:
  [agent-storage.md](./agent-storage.md). Kinds: file, diff, image, welcome, settings, untitled, chat and git
  graph; external only flags file/image. Diff, image and git graph have no EditorState.
- Each pane has one clean unpinned temporary tab. Edits, pinning, dragging, splitting or preserving promote it.
  Replacement skips closed tabs; caches release without pane references. Last-tab close collapses its split;
  close-all leaves one empty primary. Running Agent tabs block every close path, including non-UI callers.
- `EditorArea` keeps the primary pane in one stable subtree. Opening/collapsing a split or Git graph resizes a
  live EditorView instead of remounting it, preserving CodeMirror scroll. Each pane is a rounded shell card
  whose tab row sits above a compact 28px breadcrumb header. The header appears only when the active tab has
  a file path (not welcome, settings, chat, untitled or external tabs).
  The block-tone splitter is the canvas gap and never wraps or remounts either live view.

## CodeMirror

- One EditorView per pane; `stateCache` swaps via `setState`, and `editor/mirror.ts` forwards split ChangeSets.
  Never store views or states in zustand.
- Line-number gutters keep their fixed left offset while long lines scroll horizontally; the gutter never pans
  with the code.
- `store/diffMarks` caches disk patches per root+rel; `editor/diffGutter` draws changed-line bars and reapplies
  after swaps. Dirty gutter blame reads the buffer.
- `editor/blame` draws one current-line widget. Edits hide it and line changes cancel pending work; versioned
  results reject stale rows. Project files only; dirty rows inherit none. Alt events pass through.
- Cmd/Ctrl-click resolves imports and identifier chains with bounded cached scanning. Import-link decorations
  scan one viewport window plus look-ahead and reuse it until scrolling leaves that coverage. Import paths use
  project `tsconfig`/`jsconfig` aliases (including `extends` and `references`), then the nearest workspace
  `node_modules` package entry (`exports`, `module`, `main`, `types`); resolution is workspace-contained and
  dependency opens skip the hidden-tree reveal. Theme, font, blame and wrap use Compartments; rebuilding a
  Compartment discards undo.
- Full-tier JS/TS/JSX/TSX, Python, Rust and Java states dim unused import bindings through
  `editor/unusedImports.ts`: `importBindings` reads the language tree, the usage scan skips whole import
  statements, and only the binding name gets `.cm-unused-import` plus a `data-tip` hint. Documents over 256K,
  large/preview tiers and non-ASCII bindings stay untouched. The `dimUnusedImports` setting toggles it live and
  an already-satisfied toggle skips the rebuild. Rescans are coalesced so typing stays cheap: documents up to
  32K rescan synchronously, larger ones remap the current marks while typing and rescan once input pauses
  (120ms), parse advances only arm a scan when none is pending, and an unchanged result skips the repaint.
  Heuristic only: mentions in comments, strings or property keys count as use, and nothing is type-checked or
  removed.
- Editor and file-tab context menus target the selected file tab for favorite toggles, regular save, save without
  formatting and save-and-format. The editor menu also provides clipboard edits, path copies, reveal, format and
  references. Preserve a selection when the click lands inside it; otherwise move the caret. Paste reads through
  Tauri's native clipboard to avoid WKWebView's extra paste confirmation, then edits through the mounted view so
  dirty state, mirrors and undo stay connected. External file grants cannot copy a relative path.
- Cmd+F never seeds from selection; confirmed jumps center the match. Rainbow brackets color grammar pairs in
  full-tier states with bounded viewport work, cached for the visible range plus look-ahead and a Compartment
  toggle. Git worktree locks use `gitEditCompartment`, reapplied after swaps and released on failure.
- The right-edge symbol ruler (`SymbolRuler`) draws structure ticks from the same `outlineFor` cache as the
  Structure panel (top-level plus two member levels, capped) and find hits from the pane's live `SearchQuery`;
  it pokes `searchMarks` because a query dispatch is not a document change. Ticks activate the pane and tab
  before `jumpToLine`. Preview tabs show no editor and no ruler. The 8px column sits at `right: 12px`, between
  the 10px scrollbar/diff strip and the conflict ruler (`right: 21px`). Outline events fan out to every
  subscriber, so the panel and both pane rulers coexist.
- The title-bar symbol path reuses `outlineFor` and hits symbols with `symbolPathAt` at the active pane's
  primary caret, so several declarations on one line resolve independently. It follows selection and document
  changes only: top-level symbols and one member level, never function/method bodies or locals. Pointer movement
  and scrolling never re-resolve it. Each pane keeps its own path in `useCursorSymbol.byGroup`; a crumb
  activates the pane/tab through `jumpToLine`, and the path survives blur so the crumbs stay clickable.
  `TitleBreadcrumbs` folds middle path and symbol crumbs when space shrinks, keeping the file name and
  innermost symbols. Preview, external, diff, image, welcome and settings tabs never mount the extension.

## Scroll position

- Viewport memory is a visible-line anchor (1-based line + within-line offset) plus horizontal offset; raw pixels
  are only the fallback for an unmeasured view. Batch edits, whole-document replacements, disk reloads and tab
  switches keep that anchor, so a change above the viewport or a line-height change no longer pulls the reader
  to the top. The thumb ratio necessarily moves when total height changes; the same visible row is what stays.
- Whole-document replacements (format-on-save, save-time whitespace tidying, formatter output) map the selection
  by line/column first, preserving the caret and every multi-cursor. A mounted view scrolls back to the target
  line and restores `scrollLeft`; an unmounted tab rebuilds with the mapped selection and restores on remount.
- The find bar's replace-all wraps `@codemirror/search`'s `replaceAll` in a CodeMirror scroll snapshot mapped
  through the transaction's changes. Replace-next still scrolls to the next match (intended).
- A restored session / LRU rebuild with a saved caret but no scroll memory opens on that caret line, not line 1.
  Background disk reloads rebuild the state with the tab store's saved caret, so a text file reloads where the
  reader left it.

## Completion and formatting

- Full-tier JS/TS/TSX, Python, Rust, Go, Java and C/C++ use `smartComplete` unless lightweight; other modes use
  words; large/preview omit completion. Completion is heuristic only: no type checking, definitions or
  rename. Import scanning is bounded and cached.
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
