<p align="center"><img src="assets/icon.png" width="88" alt="Tide app icon" /></p>
<h1 align="center">Tide</h1>
<p align="center"><strong>A lightweight alternative to VS Code.</strong><br />Plan with an AI agent, write code, run tests, and review changes in one workspace.</p>
<p align="center">English · <a href="README.zh-CN.md">简体中文</a></p>

[![Tide light workspace with code, a sample AI chat, and a terminal](site/public/screenshots/workspace-light.webp)](site/public/screenshots/workspace-light.webp)

[![Tide dark workspace with code, a sample AI chat, and a terminal](site/public/screenshots/workspace-dark.webp)](site/public/screenshots/workspace-dark.webp)

## AI agents

Tide automatically detects supported **agent CLIs** on your machine so you can work with AI directly in the editor.

- **Share context** — Mention project files with `@` or add selected code, terminal errors, and screenshots to the chat.
- **Plan before editing** — Ask follow-up questions and refine the plan in read-only mode. Start implementation when you’re ready.
- **Review each file** — Compare changes from the current turn, mark files as reviewed, and undo unwanted edits.

## Features

- **Low memory usage** — Built with Rust and Tauri, Tide loads panels on demand and releases inactive views.
- **Editor and icon themes** — Choose from 20+ editor themes and 8 file icon sets in light and dark workspaces.
- **Git and terminal** — Browse the commit graph, compare changes, manage branches, and run multiple terminal sessions.

For a dedicated Git client, see [GitGT](https://github.com/biugle/gitgt).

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
