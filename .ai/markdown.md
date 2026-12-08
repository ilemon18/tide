---
summary: Markdown editing, preview and image containment
scope:
  - .ai/markdown.md
  - src/components/MarkdownPreview.tsx
  - src/components/MarkdownRenderer.tsx
  - src/lib/markdown.ts
  - src/editor/markdownDocs.ts
keywords:
  - markdown
  - preview
  - image
  - link
  - 预览
  - 图片
  - 链接
---
# Markdown editing and preview

## Ownership

`MarkdownPreview` owns the split pane, `MarkdownRenderer` renders GFM, `lib/markdown.ts` resolves paths and
`editor/markdownDocs.ts` multiplexes updates. Tabs/CodeMirror: [editor.md](./editor.md).

## Preview lifecycle

- Per-pane/tab `markdownPreview` keeps source ratios on move; close, rename, replacement and merge clear it.
  Dirty text keeps the source editor mounted beside the preview.
- `markdownDocs` publishes CodeMirror text independently of split mirroring. Updates coalesce to one render
  with a guaranteed trailing render; preview scrolling stays independent. Parsing is lazy-loaded.

## Safety

- Reject HTML and navigation; links never replace the editor WebView. Images resolve only to relative
  workspace raster paths; remote, absolute, escaping, data/file and SVG sources fall back to alt text.
- `resolveMarkdownImage` is the lexical first pass; Rust containment remains authoritative. Failed reads show
  the fallback label, and object URLs are revoked on disposal.

## Change map

Keep preview throttling, image containment and link blocking aligned. Gate: [checks.md](./checks.md).
