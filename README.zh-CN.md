<p align="center"><img src="assets/icon.png" width="88" alt="Tide 应用图标" /></p>
<h1 align="center">Tide</h1>
<p align="center"><strong>轻量、快速、可掌控的 AI 开发环境。</strong><br />与 AI Agent 推敲方案、编写代码。运行测试、审查改动，也无需离开编辑器。</p>
<p align="center"><a href="README.md">English</a> · 简体中文</p>

[![Tide 浅色工作区示例，展示代码、AI Agent 和终端](site/public/screenshots/workspace-light.webp)](site/public/screenshots/workspace-light.webp)

[![Tide 深色工作区示例，展示代码、AI Agent 和终端](site/public/screenshots/workspace-dark.webp)](site/public/screenshots/workspace-dark.webp)

## AI Agent

Tide 自动识别本机安装的 **AI Agent**。

- **提供上下文**　用 `@` 引用文件，或把选中的代码、终端报错和截图加入对话。
- **先规划，再执行**　在只读模式下推敲方案，确认后再让 Agent 修改代码。
- **并行写入保护**　多个 Agent 要写入同一项目或其子目录时，可等待、让本轮只读、改用独立工作树，或确认并行写入。
- **任务变更**　在 Agent 任务中心选择比较起点，查看跨轮净差异。可创建检查点，逐文件标记审查进度，按文件或代码块恢复。
- **审查与暂存**　逐文件审查或撤销改动。从最新回复跳转到 Git，筛选本轮涉及的文件，逐行暂存。
- **任务总结**　按文件或对话轮次回看改动，查看审查状态和验证结果。

## 功能亮点

- **低内存占用**　基于 Rust 和 Tauri，按需加载面板，释放闲置视图。
- **工作现场**　各项目和工作树分别记住分屏、标签、阅读位置和终端启动目录。未保存文件与 Agent 草稿的恢复可在设置中分别开启。恢复的队列保持暂停，终端需手动启动。
- **实时预览**　分屏预览 Markdown，或用 Go Live 在保存 HTML 时自动刷新页面。
- **Git 与终端**　浏览提交图谱、管理分支，同时运行多个终端会话。
- **个性化主题**　内置 20 多套编辑器主题和 8 套文件图标，支持浅色和深色外观。

独立 Git 客户端推荐 [GitGT](https://github.com/biugle/gitgt)。

## 编辑与查看

- 在设置中为项目启用语言服务，打开受支持的源码文件，在状态栏选择「项目工具 → 语言服务」。可以搜索项目符号、跳转到实现、逐层查看调用关系。选中代码请求重构，或按 F2 重命名。先查看各文件的原文和替换内容，再应用到编辑器。可用操作取决于本机语言服务器。
- 在命令面板搜索「临时文件」可新建或切换未命名草稿。需要长期保留的内容请另存为文件。每个项目能恢复的草稿数量和大小有限。
- 打开文件或草稿，运行「查看 JSON / CSV / TSV」可筛选当前编辑内容的只读快照。文档上限为 50 万字符，表格最多 100 列、5 万个单元格。
- 「大文件与日志」按页读取磁盘内容，可筛选当前页或跟随文件末尾。超出编辑器读取限制的常见文本文件（如日志、CSV 和 JSON）会自动进入此模式。
- 命令行可用 `tide src/main.ts:12:5` 打开第 12 行第 5 列，省略列号则定位到行首。实际存在的完整路径优先。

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
