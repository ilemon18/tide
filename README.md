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
  <img src="docs/screenshots/workspace.svg" alt="Illustrative Tide workspace with a project tree, open files, code, and integrated terminal" />
</p>

## Overview

Tide combines editing, project navigation, terminal work, local coding agents, and Git review in one desktop workspace. Project history and large previews load on demand and stay within configured bounds.

## Features

- **Editor and navigation** — CodeMirror 6 editing, multi-file tabs, split views, syntax highlighting, formatting, outline, and project-wide search.
- **Git workflow** — stage and unstage files or selected lines, compare changes, inspect blame, and use commit history with branch and tag filters. Create branches and tags, manage stashes, push changes, and continue or recover common Git operations from the Git menu.
- **Git preview limits** — commit history and file lists load as needed. The inline diff limit is configurable; the default is **200 KB or 2,000 lines**. Larger diffs are skipped in the small preview.
- **Local coding agents** — connect the Codex or Claude Code command-line tool and use it in a dedicated tab. Each provider handles its own authentication and model access.
- **Integrated terminal** — keep multiple terminal sessions alongside the editor.
- **Personalized workspace** — 21 color themes, system-aware day/night appearance, separate editor and interface font settings, session restore, and six interface languages. Git has an independent language setting, defaulting to English, with Chinese, Russian, and French also available.

The Git extension requires a local Git installation and works in standard repositories, including linked worktrees. Tide reads repository history and configuration through Git; it does not import another Git client's data or settings.

## Interface previews

These interface previews use fictional sample project, commit, and identity data.

### Git history

<p align="center">
  <img src="docs/screenshots/git-history.svg" alt="Illustrative Tide Git history view with branch and tag filters, a commit graph, and selected commit details" />
</p>

Git settings keep diff preview limits and global Git identity visible in one place.

<p align="center">
  <img src="docs/screenshots/git-settings.svg" alt="Illustrative Tide Git settings with configurable diff limits and fictional global identity" />
</p>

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
- Open **Source Control** to review changes. In a Git repository, the Git history view can be opened from the source-control panel or the status bar.
- Open the integrated terminal for project commands. To use a coding agent, install and configure its command-line tool first.

## Build from source

Development requires Node.js 22, pnpm 10, and a stable Rust toolchain, plus the native prerequisites for Tauri on your operating system.

```sh
pnpm install
pnpm tauri dev
```

## License

Tide is released under the [MIT License](LICENSE).
