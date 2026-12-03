<p align="center"><img src="assets/icon.png" width="88" alt="Tide app icon" /></p>
<h1 align="center">Tide</h1>
<p align="center">A lighter home for everyday work.<br />A desktop text editor with Git, local coding agents, and a terminal.</p>
<p align="center">English · <a href="README.zh-CN.md">简体中文</a></p>
<p align="center"><a href="https://github.com/ilemon18/tide/releases/latest">Download</a> · <a href="https://github.com/ilemon18/tide/releases">Release notes</a> · <a href="docs/website.md">Product website</a></p>

Tide keeps text, code, project context, and Git review in one desktop workspace. It is built with
Rust, Tauri 2, React, and CodeMirror 6, with feature panels and repository history loaded on demand.

## A workspace that feels like yours

**Light appearance**

[![Tide light demo: text editing, a sample agent conversation, and a terminal](site/public/screenshots/workspace-light.webp)](site/public/screenshots/workspace-light.webp)

**Dark appearance**

[![Tide dark demo: text editing, a sample agent conversation, and a terminal](site/public/screenshots/workspace-dark.webp)](site/public/screenshots/workspace-dark.webp)

Actual Tide captures from a fictional demo repository. The names, files, and sample agent
conversation are illustrative data. The [website gallery](site/public/screenshots) also includes Git
graph and Home captures in both appearances.

## Everyday tools, within reach

| Tool               | What you can do                                                                                                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Text and code      | Syntax highlighting, folding, multi-cursor editing, find/replace, formatting, tabs, and split editor panes. Open a single file from the system or drag it into Tide.            |
| Markdown           | Preview documentation, tables, diagrams, and local images beside the source.                                                                                                    |
| Source control     | Stage/unstage files or selected lines, commit, stash, compare side-by-side or unified diffs, inspect blame, and handle conflicts.                                               |
| Git history        | Filter a commit graph by branch, author, message, tag, and time. Resize columns and details; branch, merge, cherry-pick, rebase, reset, tag, and recover.                       |
| Local agents       | Use Codex CLI or Claude Code in dedicated chats with files, selections, images, and skills. Choose models, reasoning, permissions, or planning mode and restore previous chats. |
| Terminal           | Keep multiple project sessions. Hidden panels preserve processes; completed commands refresh Git status.                                                                        |
| Project navigation | Search across files, inspect symbols in Structure, view Tasks and Problems, and return to recent projects.                                                                      |
| Favorite files     | Add files yourself, open the searchable list with Ctrl/Command + E, copy paths, or reveal a file in its folder.                                                                 |
| Your preferences   | 20+ themes, light/dark appearance, editor/interface/terminal font controls, configurable shortcuts, session restore, and settings transfer.                                     |
| Updates            | Read published release notes and check for app updates from Tide.                                                                                                               |

The interface supports English, Simplified Chinese, Traditional Chinese, Japanese, Korean, and
Spanish. Git has an independent language choice: English by default, plus Chinese, French, and
Russian.

## Lightweight by design

Feature panels load when opened and release inactive views. Commit history is paged and Git previews
are bounded: the small preview defaults to **200 KB or 2,000 lines**, configurable in Git settings.
Large previews are skipped before parsing. The status-bar memory indicator updates only in the
foreground.

Git tools require a local Git installation and a standard working repository, including linked
worktrees. Tide reads Git's own history and configuration. For a dedicated Git client, see
[GitGT](https://github.com/biugle/gitgt).

## Download and get started

| System       | Published installer                                                                         |
| ------------ | ------------------------------------------------------------------------------------------- |
| macOS 10.15+ | [Universal DMG — Apple silicon and Intel](https://github.com/ilemon18/tide/releases/latest) |
| Windows x64  | [EXE installer](https://github.com/ilemon18/tide/releases/latest)                           |

On macOS, open the DMG and drag Tide into Applications. On Windows, run the EXE installer. Unsigned
builds may require the operating system's first-launch confirmation. No Linux or mobile installer is
currently published.

You can also install the latest macOS release from Terminal:

```sh
curl -fsSL https://github.com/ilemon18/tide/releases/latest/download/install.sh | sh
```

- Open a file or project folder. Opening a single file does not open its parent folder as a project.
- Open **Source Control** to review changes and the commit graph. Status-bar Git controls remain
  available even when the Source Control activity is hidden.
- Install and authenticate Codex CLI or Claude Code separately to use local agents. Custom-provider
  API keys use the operating system's secret store and stay out of settings exports.

## Development and website

See [development setup](docs/development.md) for desktop commands and the isolated Tide Dev build.
The independent `site/` project contains the product website, real screenshots, platform downloads,
FAQ, and published updates. [Website development and Vercel deployment](docs/website.md) covers
local preview, main-only deployment, public metadata, and screenshot privacy.

## License

[MIT](LICENSE).
