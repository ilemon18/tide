<p align="center"><img src="assets/icon.png" width="88" alt="Tide app icon" /></p>
<h1 align="center">Tide</h1>
<p align="center"><strong>A lightweight IDE for AI-assisted development.</strong><br />Plan with an AI agent, write code, run tests, and review changes in one workspace.</p>
<p align="center">English · <a href="README.zh-CN.md">简体中文</a></p>

[![Tide light workspace with code, a sample AI chat, and a terminal](site/public/screenshots/workspace-light.webp)](site/public/screenshots/workspace-light.webp)

[![Tide dark workspace with code, a sample AI chat, and a terminal](site/public/screenshots/workspace-dark.webp)](site/public/screenshots/workspace-dark.webp)

## AI agents

Tide automatically detects locally installed **AI agents**.

- **Share context** — Mention files with `@` or attach code selections, terminal errors, and screenshots.
- **Plan first** — Refine a plan in read-only mode, then let the agent edit.
- **Parallel agents** — When agents need write access to overlapping folders, wait, make this turn read-only, move to a separate worktree, or explicitly allow concurrent writes.
- **Task changes** — In the Agent task center, compare the working tree with the start of a task, a turn, or a named checkpoint. Track review progress and restore files or selected hunks.
- **Review and stage** — Review or undo edits file by file. Open the latest turn’s files in Git to stage individual lines.
- **Task summary** — Trace changes across turns by file and see review status and verification results.

## Highlights

- **Low memory usage** — Built with Rust and Tauri, Tide loads panels on demand and releases inactive views.
- **Resume work** — Each project and worktree remembers panes, tabs, reading positions, and terminal launch folders. Enable unsaved file and agent draft recovery separately in Settings. Restored queues stay paused and terminals wait for a manual restart.
- **Live previews** — Preview Markdown beside the source. Go Live reloads HTML pages on save.
- **Git and terminal** — Browse the commit graph, manage branches, and run multiple terminal sessions.
- **Themes** — Choose from 20+ editor themes and 8 file icon sets for light and dark workspaces.

For a dedicated Git client, see [GitGT](https://github.com/biugle/gitgt).

## Editing and viewing files

- Enable language services for the project in Settings and open a supported source file. In **Project tools → Language services**, search project symbols, find implementations, follow callers and callees, or refactor a selection. Press F2 to rename. Review the original and replacement text before applying edits to buffers. Available actions depend on the installed server.
- In the command palette, **Scratch files** creates or switches between untitled drafts. Each project restores a limited set of drafts. Save important work to disk.
- **View JSON / CSV / TSV** filters a read-only snapshot of the active buffer. Limits are 500,000 characters, 100 columns and 50,000 cells.
- **Large file and log viewer** reads from disk. Filter one page at a time or follow the end of the file. Common text formats such as logs, CSV and JSON open here automatically above the editor read limit.
- Run `tide src/main.ts:12:5` to jump to line 12, column 5. The column defaults to 1. Existing literal paths take precedence.

## Download

| System | Download |
| --- | --- |
| macOS 10.15+ | [Universal DMG (Apple silicon and Intel)](https://github.com/ilemon18/tide/releases/latest) |
| Windows x64 | [EXE](https://github.com/ilemon18/tide/releases/latest) |

**Install from Terminal on macOS**

```sh
curl -fsSL https://github.com/ilemon18/tide/releases/latest/download/install.sh | sh
```

## License

[MIT](LICENSE).
