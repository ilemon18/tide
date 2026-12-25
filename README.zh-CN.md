<p align="center"><img src="assets/icon.png" width="88" alt="Tide 应用图标" /></p>
<h1 align="center">Tide</h1>
<p align="center"><strong>轻量级的 VS Code 替代方案</strong><br />与 AI Agent 推敲方案、编写代码。运行测试、审查改动，也无需离开编辑器。</p>
<p align="center"><a href="README.md">English</a> · 简体中文</p>

[![Tide 浅色工作区示例，展示代码、AI Agent 和终端](site/public/screenshots/workspace-light.webp)](site/public/screenshots/workspace-light.webp)

[![Tide 深色工作区示例，展示代码、AI Agent 和终端](site/public/screenshots/workspace-dark.webp)](site/public/screenshots/workspace-dark.webp)

## AI Agent

Tide 自动识别本机已安装的兼容 **Agent CLI**，让你直接在编辑器里与 AI 协作。

- **提供上下文**　用 `@` 引用项目文件，或把选中的代码、终端报错和截图加入对话。
- **先规划，再执行**　在只读规划模式下追问细节、调整方案。确认后，再让 Agent 修改代码。
- **逐文件审查**　查看本轮修改前后的差异，标记已审查的文件，撤销不需要的改动。

## 特性

- **低内存占用**　Tide 基于 Rust 和 Tauri 构建，按需加载功能面板，释放闲置视图。
- **个性化主题**　内置 20 多套编辑器主题和 8 套文件图标主题，支持浅色和深色外观。
- **Git 与终端**　浏览提交图谱、对比文件差异、管理分支，同时运行多个终端会话。

独立 Git 客户端推荐 [GitGT](https://github.com/biugle/gitgt)。

## 下载

| 系统 | 下载 |
| --- | --- |
| macOS 10.15+ | [Universal DMG（Apple 芯片与 Intel）](https://github.com/ilemon18/tide/releases/latest) |
| Windows x64 | [EXE](https://github.com/ilemon18/tide/releases/latest) |

**macOS 命令行安装**

```sh
curl -fsSL https://github.com/ilemon18/tide/releases/latest/download/install.sh | sh
```

## 许可证

[MIT](LICENSE)。
