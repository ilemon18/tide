<p align="center"><img src="assets/icon.png" width="88" alt="Tide 应用图标" /></p>
<h1 align="center">Tide</h1>
<p align="center"><strong>轻量级的 VS Code 替代方案</strong><br />与 AI Agent 推敲方案、编写代码。运行测试、审查改动，也无需离开编辑器。</p>
<p align="center"><a href="README.md">English</a> · 简体中文</p>

[![Tide 浅色工作区示例，展示代码、AI Agent 和终端](site/public/screenshots/workspace-light.webp)](site/public/screenshots/workspace-light.webp)

[![Tide 深色工作区示例，展示代码、AI Agent 和终端](site/public/screenshots/workspace-dark.webp)](site/public/screenshots/workspace-dark.webp)

## AI Agent

Tide 自动识别本机安装的 **AI Agent**。

- **提供上下文**　用 `@` 引用文件，或把选中的代码、终端报错和截图加入对话。
- **先规划，再执行**　在只读模式下推敲方案，确认后再让 Agent 修改代码。
- **审查与暂存**　逐文件审查或撤销改动。从最新回复跳转到 Git，筛选本轮涉及的文件，逐行暂存。
- **任务总结**　按文件或对话轮次回看改动，查看审查状态和验证结果。

## 功能亮点

- **低内存占用**　基于 Rust 和 Tauri，按需加载面板，释放闲置视图。
- **实时预览**　分屏预览 Markdown，或用 Go Live 在保存 HTML 时自动刷新页面。
- **Git 与终端**　浏览提交图谱、管理分支，同时运行多个终端会话。
- **个性化主题**　内置 20 多套编辑器主题和 8 套文件图标，支持浅色和深色外观。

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
