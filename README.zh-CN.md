<p align="center">
  <img src="assets/icon.png" width="88" alt="Tide 应用图标" />
</p>

<h1 align="center">Tide</h1>

<p align="center">
  面向日常开发的轻量桌面代码编辑器。<br />
  基于 Rust、Tauri 2、React 和 CodeMirror 6 构建。
</p>

<p align="center">
  <a href="README.md">English</a> · 简体中文
</p>

<p align="center">
  <a href="https://github.com/ilemon18/tide/releases/latest">下载最新版本</a>
</p>

<p align="center">
  <img src="docs/screenshots/workspace.svg" alt="Tide 工作区示意图，显示项目文件树、已打开文件、代码和集成终端" />
</p>

## 项目介绍

Tide 将代码编辑、项目导航、终端、本地 AI 编程助手和 Git 审查整合到同一个桌面工作区。它保留熟悉的编辑习惯，并让项目历史与大文件预览按需加载且受容量限制。

## 功能

- **编辑与导航**：基于 CodeMirror 6，支持多文件标签、分屏、语法高亮、代码格式化、大纲和项目全局搜索。
- **Git 工作流**：暂存或取消暂存文件和选中行、比较更改、查看逐行归属，并按分支和标签筛选提交历史；还可创建分支和标签、管理贮藏、推送更改，以及在 Git 菜单中继续或恢复常见操作。
- **Git 预览限额**：提交历史与文件列表按需加载。小型差异预览上限可配置，默认**200 KB 或 2,000 行**；超过任一上限时会跳过预览。
- **本地 AI 编程助手**：连接 Codex 或 Claude Code 命令行工具，并在独立标签页中使用。账号认证和模型访问由对应工具管理。
- **集成终端**：在编辑器旁保留多个终端会话。
- **个性化工作区**：21 套配色主题、跟随系统切换日夜外观、独立的编辑器与界面字体设置、会话恢复和六种界面语言。Git 另有独立语言设置，默认英文，也可选择中文、俄语和法语。

Git 功能需要本机已安装 Git，适用于标准仓库及链接工作树。Tide 通过 Git 读取仓库历史和配置，不会导入其他 Git 客户端的数据或设置。

## 界面示意图

以下界面使用虚构的项目、提交和身份信息。

### Git 提交历史

<p align="center">
  <img src="docs/screenshots/git-history.svg" alt="Tide Git 提交历史示意图，显示分支和标签筛选、提交图及提交详情" />
</p>

Git 设置在同一处管理差异预览上限和全局提交身份。

<p align="center">
  <img src="docs/screenshots/git-settings.svg" alt="Tide Git 设置示意图，显示可配置的差异上限和虚构的全局身份信息" />
</p>

## 下载与安装

当前版本提供 **macOS 通用安装包**（Apple 芯片和 Intel）及 **Windows x64 安装包**。请前往 [GitHub Releases](https://github.com/ilemon18/tide/releases/latest) 下载。

### macOS

1. 下载并打开 `.dmg` 文件。
2. 将 **Tide** 拖到 **Applications（应用程序）**。
3. 从应用程序文件夹打开 Tide，然后推出已挂载的磁盘。

需要 macOS 10.15 或更高版本。如果下载的版本未签名且 macOS 阻止首次启动，请在“应用程序”中按住 Control 点击 Tide，选择“打开”，然后确认提示。

也可以在终端中安装最新版本：

```sh
curl -fsSL https://github.com/ilemon18/tide/releases/latest/download/install.sh | sh
```

### Windows

下载并运行 `.exe` 安装程序。如果该版本未签名，Windows SmartScreen 可能会提示确认是否运行。

## 开始使用

- 从文件菜单打开项目文件夹，也可以将文件夹拖入 Tide。
- 打开**源代码管理**查看更改。在 Git 仓库中，可从源代码管理面板或状态栏打开提交历史视图。
- 在集成终端中运行项目命令。使用 AI 编程助手前，请先安装并配置对应的命令行工具。

## 从源码运行

开发环境需要 Node.js 22、pnpm 10、稳定版 Rust 工具链，以及操作系统对应的 Tauri 原生依赖。

```sh
pnpm install
pnpm tauri dev
```

## 许可证

Tide 使用 [MIT 许可证](LICENSE)。
