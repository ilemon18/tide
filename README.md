<p align="center">
  <img src="assets/icon.png" width="88" alt="Tide app icon" />
</p>

<h1 align="center">Tide</h1>

<p align="center">
  A lightweight desktop code editor for focused everyday work.<br />
  Built with Rust, Tauri 2, React, and CodeMirror 6.
</p>

<p align="center">
  <a href="README.zh-CN.md">简体中文</a> · English
</p>

<p align="center">
  <a href="https://github.com/ilemon18/tide/releases/latest">Download the latest release</a>
</p>

<p align="center">
  <img src="docs/screenshots/workspace.png" alt="Tide editing a project file in the workspace" />
</p>

## Overview

Tide combines editing, project navigation, terminal work, local coding agents, and Git review in one desktop workspace. Project history and large previews load on demand and stay within configured bounds.

## Features

- **Editor** — CodeMirror 6 with syntax highlighting, formatting, multi-file tabs, split views, find and replace, line blame, and side-by-side or unified diffs.
- **Project tools** — Browse files in list or tree view, inspect symbols in the structure panel, search across a project, and track tasks and Problems diagnostics.
- **Git source control** — Stage or unstage files and selected lines, review changes, inspect blame, commit, stash, and manage branches and tags. Push, pull, and fetch from the same workspace.
- **Git history** — Browse a commit graph with branch, tag, author, message, and date filters. Create branches and tags, merge, cherry-pick, rebase, reset, and check out commits. Common recovery actions and Git settings are available in the app.
- **Local coding agents** — Use Codex CLI or Claude Code in dedicated chats. Pick models and reasoning levels, manage permissions, resume chats, and add project context. Authentication remains with the installed CLI.
- **Integrated terminal** — Keep multiple terminal sessions beside the editor and hide the panel without ending running processes.
- **Personalized workspace** — 20+ themes, system-aware light and dark appearance, separate editor and interface font settings, session restore, and six interface languages. Git has its own language setting, defaulting to English, with Chinese, Russian, and French available.
- **Memory-aware loading** — Git history and large previews load on demand. The small diff preview defaults to **200 KB or 2,000 lines**; either limit can be changed in Git settings, and oversized diffs are skipped before parsing. Inactive Source Control, Structure, Tasks, and Agent panels are unloaded until opened.

Git features require a local Git installation and work in standard repositories, including linked worktrees. Tide reads repository history and configuration through Git; it does not import another Git client's data or settings.

## Download and install

The current release provides a **universal macOS installer** (Apple silicon and Intel) and a **Windows x64 installer**. Download them from [GitHub Releases](https://github.com/ilemon18/tide/releases/latest).

### macOS

1. Download and open the `.dmg` file.
2. Drag **Tide** to **Applications**.
3. Open Tide from Applications, then eject the mounted disk.

macOS 10.15 or later is required. If the downloaded build is unsigned and macOS blocks its first launch, Control-click Tide in Applications, choose **Open**, then confirm the prompt.

You can also install the latest release from Terminal:

```sh
curl -fsSL https://github.com/ilemon18/tide/releases/latest/download/install.sh | sh
```

### Windows

Download and run the `.exe` installer. If the build is unsigned, Windows SmartScreen may ask you to confirm that you want to run it.

## Getting started

- Open a project folder from the file menu or drop a folder onto Tide.
- Open **Source Control** to review changes. In a Git repository, open the commit graph from the source-control panel or status bar.
- Open the integrated terminal for project commands. To use a coding agent, install and configure Codex CLI or Claude Code first.

## Build from source

Development requires Node.js 22, pnpm 10, and a stable Rust toolchain, plus the native prerequisites for Tauri on your operating system.

```sh
pnpm install
pnpm tauri dev
```

## License

Tide is released under the [MIT License](LICENSE).
