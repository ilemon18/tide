# Unreleased

- Diff actions and Settings categories stay accessible in narrow panes. Editable diffs follow theme and font changes without losing unsaved edits.
- 窄分栏中也能使用差异视图的操作按钮和设置分类。可编辑的差异视图会同步更新主题和字体，并保留未保存的修改。
- Dragging files into the editor keeps the file tree from scrolling sideways.
- 将文件拖入编辑器时，文件树不再横向滚动。
- Selecting a tab with assistive technology no longer triggers its close button.
- 使用辅助功能切换标签页时，不再误触关闭按钮。
- Dictate editable Agent drafts with a configured transcription model. Play local audio in chat and choose a separate sound for plan decisions.
- 使用自选转写模型口述 Agent 草稿，编辑后再发送。聊天中可播放本地音频，计划确认也可单独设置提示音。
- Jump to definitions and find references across JavaScript and TypeScript files, including renamed imports.
- 在 JavaScript 和 TypeScript 文件间跳转到定义、查找引用，支持重命名的导入。
- Chat keeps search, history and new chat in the header. Keyboard navigation shows focus outlines while pointer clicks leave them hidden.
- 聊天顶部保留搜索、历史记录和新建会话入口。键盘导航时显示焦点框，鼠标点击时隐藏。
- Welcome windows open sooner. Tide restores editor tabs and the file tree in parallel and prioritizes visible files during refreshes.
- 欢迎窗口更快显示。Tide 并行恢复编辑器标签和文件树，刷新时优先处理可见文件。
- Agent saves only changed messages during routine checkpoints. Context compaction reserves room for summary instructions and avoids sending branch history twice.
- Agent 日常保存时只写入有变化的消息。压缩上下文时会为摘要指令预留空间，避免重复发送分支历史。
- Project search stops outdated scans when you change the query. Hidden windows pause Git polling and chat timers.
- 更改搜索词时，项目搜索会停止上一次扫描。窗口隐藏时暂停 Git 轮询和聊天计时显示更新。
