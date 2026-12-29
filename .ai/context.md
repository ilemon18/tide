# Tide

UI `src/`; Rust `src-tauri/`; IPC `src/lib/ipc.ts`; caps `src/lib/memoryBudget.ts`. Regenerate outputs.

<!-- BEGIN GENERATED ROUTES -->
| Doc | Summary |
|---|---|
| [agent-composer.md](./agent-composer.md) | Input, mentions, questions and plans |
| [agent-storage.md](./agent-storage.md) | History, paging and persistence |
| [agent.md](./agent.md) | Providers, turns, events and reply UI |
| [browser.md](./browser.md) | Remote pages, snapshots |
| [checks.md](./checks.md) | Guards and documentation contracts |
| [configuration.md](./configuration.md) | Configuration transfer and scheduled backups |
| [editor.md](./editor.md) | Tabs, files, CodeMirror and formatting |
| [file-tree.md](./file-tree.md) | Workspace tree, folder chains and watchers |
| [git-extensions.md](./git-extensions.md) | Git graph and environment tools |
| [git-tools.md](./git-tools.md) | Git graph, tags and previews |
| [git-ui.md](./git-ui.md) | Git workflow dialogs and configuration |
| [git.md](./git.md) | Git actions, diffs and conflicts |
| [i18n.md](./i18n.md) | Locales, UI copy and coded errors |
| [icons.md](./icons.md) | Functional UI icon masters, prompts and generated consumers |
| [live-preview.md](./live-preview.md) | HTML preview and local service lifetimes |
| [markdown.md](./markdown.md) | Markdown editing, preview and image containment |
| [mcp.md](./mcp.md) | Local MCP |
| [menu-bar.md](./menu-bar.md) | macOS menu-bar task progress, menu and native ownership |
| [overlays.md](./overlays.md) | Shared dialogs, overlays and anchored popovers |
| [release.md](./release.md) | Changelog, versioning and publication |
| [runtime.md](./runtime.md) | Window shell, lifecycle and memory budget |
| [settings.md](./settings.md) | Settings page structure and persistence |
| [terminal.md](./terminal.md) | PTY output, keyboard, IME and geometry |
| [themes.md](./themes.md) | Theme palettes, fonts and first paint |
| [updates.md](./updates.md) | Update checks, download and install |
| [voice.md](./voice.md) | Dictation |
| [website.md](./website.md) | Website, downloads and screenshots |
<!-- END GENERATED ROUTES -->

- IPC: only `api.*`, match DTOs.
- Paths: `(root, rel)`; authorize, canonicalize, check prefix, block traversal/symlink escapes.
- Writes: atomic sibling-temp flush/rename.
- Errors: `AppResult<T>`, `AppError::{c,p}`; no input `unwrap()`.
- Rust reaps PTYs/turns/groups/grants/watchers/browsers.
- Cursors: pointer/text/not-allowed; keep hints; center icons/text.
