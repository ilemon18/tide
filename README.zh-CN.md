<p align="center"><img src="assets/icon.png" width="88" alt="Tide 应用图标" /></p>
<h1 align="center">Tide</h1>
<p align="center">让日常工作轻一点。<br />集成 Git、本地智能体与终端的桌面文本编辑器。</p>
<p align="center"><a href="README.md">English</a> · 简体中文</p>
<p align="center"><a href="https://github.com/ilemon18/tide/releases/latest">下载</a> · <a href="https://github.com/ilemon18/tide/releases">更新日志</a> · <a href="docs/website.md">产品官网</a></p>

Tide 将文本、代码、项目上下文与 Git 审查放进同一个桌面工作区。基于 Rust、Tauri 2、React 和
CodeMirror 6 构建，功能面板与仓库历史按需加载。

## 一个熟悉、顺手的工作区

**浅色外观**

[![Tide 浅色 Demo：文本编辑、智能体示例对话与终端](site/public/screenshots/workspace-light.webp)](site/public/screenshots/workspace-light.webp)

**深色外观**

[![Tide 深色 Demo：文本编辑、智能体示例对话与终端](site/public/screenshots/workspace-dark.webp)](site/public/screenshots/workspace-dark.webp)

使用虚构 demo 仓库拍摄的真实 Tide 界面。名称、文件与智能体示例对话均为演示数据。
[官网截图目录](site/public/screenshots)还包含 Git 提交图与首页的浅色、深色截图。

## 日常工具，触手可及

| 工具         | 支持的功能                                                                                                                    |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| 文本与代码   | 语法高亮、折叠、多光标、查找替换、格式化、标签页与编辑器分栏。从系统打开单个文件，或直接拖入 Tide。                           |
| Markdown     | 与源文件并排预览文档、表格、图表和本地图片。                                                                                  |
| 源代码管理   | 按文件或选中行暂存、取消暂存，提交、stash，查看左右或统一差异、逐行归属，处理冲突。                                           |
| Git 提交历史 | 按分支、作者、说明、标签和时间筛选提交图，调节列宽与详情区域，完成分支、合并、cherry-pick、变基、重置、标签与恢复操作。       |
| 本地智能体   | 在独立聊天中使用 Codex CLI 或 Claude Code，添加文件、选区、图片与 skill，选择模型、推理等级、权限和计划模式，恢复之前的对话。 |
| 终端         | 保留多个项目会话。隐藏面板不结束进程，命令完成后同步 Git 状态。                                                               |
| 项目导航     | 跨文件搜索，在结构面板查看符号，检查任务与问题，返回最近使用的项目。                                                          |
| 常用文件     | 手动添加文件，用 Ctrl/Command + E 打开可搜索列表，复制路径，或在文件夹中定位文件。                                            |
| 个性化设置   | 20 多套主题、浅深色外观、编辑器／界面／终端字体设置、可配置快捷键、会话恢复与配置迁移。                                       |
| 软件更新     | 在 Tide 中读取已发布更新说明并检查新版本。                                                                                    |

界面支持英文、简体中文、繁体中文、日语、韩语和西班牙语。Git 有独立语言设置，默认英文，
也可选择中文、法语或俄语。

## 从设计上控制内存

功能面板打开时才加载，非活动视图会释放。提交历史分页读取，Git 小型差异预览默认最多
**200 KB 或 2,000 行**，可在 Git 设置中调整；过大预览在解析前跳过。状态栏只在应用处于前台时
更新内存数值。

Git 功能需要本机安装 Git，适用于标准工作仓库与链接工作树。Tide 读取 Git 自身的历史和配置。
如需独立的 Git 客户端，可了解 [GitGT](https://github.com/biugle/gitgt)。

## 下载与开始使用

| 系统         | 已发布安装包                                                                      |
| ------------ | --------------------------------------------------------------------------------- |
| macOS 10.15+ | [通用 DMG — Apple 芯片与 Intel](https://github.com/ilemon18/tide/releases/latest) |
| Windows x64  | [EXE 安装程序](https://github.com/ilemon18/tide/releases/latest)                  |

macOS 打开 DMG 后将 Tide 拖入“应用程序”；Windows 运行 EXE 安装程序。未签名版本首次打开时
可能需要系统确认。目前未发布 Linux 或移动端安装包。

也可以在终端安装最新 macOS 版本：

```sh
curl -fsSL https://github.com/ilemon18/tide/releases/latest/download/install.sh | sh
```

- 打开文件或项目文件夹。打开单个文件不会把父目录作为项目打开。
- 打开**源代码管理**审查更改与提交图。即使隐藏源代码管理活动，状态栏 Git 控件仍可使用。
- 使用本地智能体前，单独安装并认证 Codex CLI 或 Claude Code。自定义供应商的 API Key 使用系统
  密钥存储，不随配置导出。

## 开发与官网

[开发说明](docs/development.md)介绍桌面启动命令与独立的 Tide Dev 开发版。
`site/` 是独立官网项目，包含真实截图、平台下载、功能介绍、FAQ 和已发布更新。
[官网开发与 Vercel 部署说明](docs/website.md)涵盖本地预览、main 分支部署、公开版本数据与截图隐私。

## 许可证

[MIT](LICENSE)。
