# Unreleased

- Enable MCP Server in Settings to share selected projects with local agents, review proposed edits and approve project scripts. The server is off by default.
- 在设置中启用 MCP 服务后，可向本机智能体共享指定项目、审阅修改建议并确认是否运行项目脚本。服务默认关闭。

- Copy update failure details from notifications or Settings → About on macOS and Windows.
- macOS 和 Windows 更新失败时，可从通知或「设置 → 关于」复制错误详情。
- Larger icons make chat and queue actions easier to see. File drops now highlight the composer with a soft background.
- 放大对话和排队消息的操作图标，拖入文件时用浅色背景标示输入区。

- Search open and recent projects by name or path. Quick Open can find open files while indexing and retry a failed index without losing your query.
- 按名称或路径查找已打开和最近使用的项目。快速打开在索引期间也能搜索已打开文件，索引失败后可保留关键词重试。
- Closing a tab selects a neighbour. Slow file previews no longer take focus back, and reloading a file keeps edits made during the read.
- 关闭标签页后就近切换。预览加载较慢时不会抢回焦点，重新加载文件时也会保留读取期间的新编辑。
- Press Enter or click Search for immediate project results. Replacements follow the same lines and columns as search, including after emoji, and keep the original line endings.
- 在项目搜索框按回车或点击搜索按钮即可立即搜索。替换与搜索使用相同的行列位置，表情符号后的匹配也能准确定位，并保留原有换行符。
- Filter Git changes by current or previous path. Stage or unstage matching files together. Tide asks before including hidden staged files in a commit.
- 按新旧路径筛选 Git 更改，批量暂存或取消暂存匹配文件。提交包含未显示的暂存文件时，Tide 会先请你确认。
- Switching panels keeps your commit draft until the project closes. Undoing a commit keeps any draft already in progress.
- 切换面板后仍保留当前项目的提交草稿，关闭项目后清除。撤销提交时会保留已填写的草稿。
- Git history keeps your search when tracking counts change. Retry failed reads in place and keep the selected merge parent while commit details load.
- Git 领先或落后数量变化时保留历史搜索。读取失败可就地重试，提交详情加载完成后也会保留所选的合并父提交。
- Windows updates start the installer directly so the update script no longer opens in the editor.
- Windows 更新时直接启动安装程序，避免在编辑器中打开更新脚本。

- Enable local history per project, compare saved versions and open a recovery copy. Add review comments across files to an Agent draft.
- 按项目开启本地历史，比较已保存的版本并打开恢复副本。在 Agent 差异中跨文件批注，选中后一起加入草稿。
- Start services from Project Commands, inspect local ports and attach selected element styles or console errors from a local page.
- 在项目命令中启动服务、查询本机端口。从本机页面选取元素样式或控制台错误，预览后加入对话。
- Create parallel Git worktrees from the same commit. Compare changes and merge a selected branch. Removing a worktree keeps its branch.
- 从同一提交创建并行 Git 工作树，比较改动后合并选中的分支。移除工作树会保留分支。

- Voice input is off by default. Turn it on in Agent settings to show the microphone. Configured services keep their previous setting.
- 语音输入默认关闭，在 Agent 设置中开启后显示麦克风。已配置语音服务的用户保留原开关状态。

- Choose VS Code or IntelliJ IDEA shortcuts in Settings. Switching asks for confirmation before replacing custom bindings.
- 设置中可切换 VS Code 和 IntelliJ IDEA 快捷键方案。切换前如有自定义快捷键，会先提示确认覆盖。

- Improved cleanup of interrupted WebView requests on macOS. Tide keeps local diagnostics for the latest Rust panic.
- 改进了 macOS 上 WebView 请求中断后的清理。Tide 会在本机保留最近一次 Rust panic 的诊断信息。
- On Windows, drag the window from empty space in the project bar. The Structure icon is hidden by default. Your saved visibility preference is preserved.
- 在 Windows 上，可拖动项目栏空白处移动窗口。「结构」图标默认隐藏，已保存的显示设置保持不变。
