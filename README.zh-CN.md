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
  <img src="docs/screenshots/workspace.png" alt="Tide 在工作区中编辑项目文件" />
</p>

## 项目介绍

Tide 将代码编辑、项目导航、终端、本地 AI 编程助手和 Git 审查整合到同一个桌面工作区。它保留熟悉的编辑习惯，并让项目历史与大文件预览按需加载且受容量限制。

## 功能

- **文本编辑**：基于 CodeMirror 6，支持语法高亮、格式化、多文件标签、分屏、查找替换、行级 blame，以及左右或统一差异视图。
- **项目工具**：以列表或树形结构浏览文件，在结构面板查看符号，搜索整个项目，并跟踪任务与 Problems 诊断。
- **Git 源代码管理**：暂存或取消暂存文件和选中行、审查更改、提交、贮藏并管理分支与标签；可在同一工作区推送、拉取和获取远端更新。
- **Git 提交历史**：按分支、标签、作者、提交说明和日期筛选提交图；支持创建分支和标签、合并、cherry-pick、变基、重置及检出提交。常用恢复操作和 Git 设置也集成在应用中。
- **本地智能体**：在独立聊天中使用 Codex CLI 或 Claude Code，选择模型和推理等级、管理权限、恢复聊天并添加项目上下文。认证由已安装的命令行工具管理。
- **集成终端**：在编辑器旁保留多个终端会话；隐藏面板不会结束正在运行的进程。
- **个性化工作区**：20 多套主题、跟随系统切换日夜外观、独立的编辑器与界面字体设置、会话恢复和六种界面语言。Git 另有独立语言设置，默认英文，也可选择中文、俄语和法语。
- **按需加载，控制内存**：提交历史和大型预览按需读取。小型差异预览默认上限为 **200 KB 或 2,000 行**，可在 Git 设置中调整；超过上限的差异会在解析前跳过。源代码管理、结构、任务和智能体面板在打开时才加载。

Git 功能需要本机已安装 Git，适用于标准仓库及链接工作树。Tide 通过 Git 读取仓库历史和配置，不会导入其他 Git 客户端的数据或设置。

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
- 打开**源代码管理**查看更改。在 Git 仓库中，可从源代码管理面板或状态栏打开提交图。
- 在集成终端中运行项目命令。使用智能体前，请先安装并配置 Codex CLI 或 Claude Code。

## 从源码运行

开发环境需要 Node.js 22、pnpm 10、稳定版 Rust 工具链，以及操作系统对应的 Tauri 原生依赖。

```sh
pnpm install
pnpm tauri dev
```

## 许可证

Tide 使用 [MIT 许可证](LICENSE)。
