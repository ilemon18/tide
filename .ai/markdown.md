---
summary: Markdown editing, preview and image containment
scope:
  - .ai/markdown.md
  - src/components/MarkdownPreview.tsx
  - src/components/MarkdownRenderer*.tsx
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

`MarkdownPreview` owns the split pane, `MarkdownRenderer` renders GFM, `src/lib/markdown.ts` resolves paths and
`src/editor/markdownDocs.ts` multiplexes updates. Editor: [editor.md](./editor.md).

- Per-pane/tab preview state preserves source ratios on move; close, rename, replacement and merge clear it. Dirty
  text keeps its source mounted. Updates coalesce with a guaranteed trailing render, lazy-load parsing and never
  couple preview/source scrolling.
- Sanitize embedded HTML before rendering. Preserve README alignment and image dimensions, block scripts,
  styles, event handlers and alternate image sources. Links never replace the editor WebView. Images resolve only to contained relative
  workspace raster paths; remote, absolute, escaping, data/file and SVG sources use alt text.
  `resolveMarkdownImage` is only lexical; Rust containment is authoritative. Revoke object URLs on disposal.
