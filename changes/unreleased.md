# Unreleased

- With inline Git blame enabled, see the latest author and time above the first line. Hover for the author list. Untracked files show uncommitted lines. Dialogs and notifications use updated status icons.
- 开启 Git 行内归属信息后，可在文件顶部查看最近的修改人和时间，悬停查看作者列表。未跟踪文件显示为未提交。对话框和通知的状态图标也已更新。
- Filter open Agent tasks by what needs attention or what is still unsent, across projects or in the current project. See which tasks need approval, an answer or a plan decision. Jump to an interrupted reply or an unsent draft without starting a turn.
- Agent 任务中心新增「待处理」和「未发送」筛选，可跨项目查看或只看当前项目。区分待授权、待回答和待确认计划的任务，直接回到中断的回复或未发送的草稿。打开会话不会自动发送。
- Open Agent tasks with `Cmd/Ctrl+Shift+J`. Search open chats by title or project name, use ↑/↓ to select and press Enter to open. Use `Cmd/Ctrl+Shift+.` to cycle through tasks needing attention. Both commands support custom shortcuts.
- 按 `Cmd/Ctrl+Shift+J` 打开 Agent 任务中心，按会话标题或项目名筛选，用 ↑/↓ 选择，按 Enter 打开。按 `Cmd/Ctrl+Shift+.` 依次跳转到待处理任务。两个命令都可从命令面板使用，也可自定义快捷键。
- Tide asks before discarding Agent drafts and queued items when closing the last view of a chat, closing multiple tabs, or switching, closing or removing a project. Close Unmodified skips chats with unsent work.
- 关闭会话的最后一个标签页、批量关闭标签页，或切换、关闭、移除项目时，Tide 会在丢弃 Agent 草稿和排队项前请你确认。「关闭未修改」会跳过有未发送内容的会话。
- With local Agent recovery enabled, failed saves appear in Agent tasks. Retry the latest draft and queue without sending anything. If a copy still fails to save when installing an update from the primary window, Tide keeps the download ready for another attempt.
- 开启 Agent 本地恢复后，任务中心会标出恢复副本保存失败的会话。可单独重试保存最新草稿和队列，不会发送消息。在主窗口安装更新时，如果副本仍未保存，Tide 会暂停安装并保留已下载的更新。
- With local recovery enabled, switching tabs keeps existing Agent drafts and queues backed up. Agent tasks identifies chats waiting for a backup. They are backed up automatically as slots open. Update installation also waits for the saved session list to include those chats.
- 开启本地恢复后，切换标签页会优先保留已有草稿和队列的恢复副本。超过上限的会话会在 Agent 任务中心标为「暂未备份」，有空位后自动备份。安装更新前还会确认恢复列表已包含相应会话。
- Fixed the editor error when showing the file’s Git blame summary. Screen readers now announce the name and task count for each Agent task filter.
- 修复了显示文件顶部 Git 归属信息时的编辑器报错。读屏软件现在可以读出 Agent 任务筛选项的名称和任务数量。
- Open Git from the latest Agent reply to review files from that turn and stage individual lines. Tide flags files that need another look and asks before including other staged files in a commit.
- 从 Agent 本轮改动卡片前往 Git，筛选涉及的文件并逐行暂存。Tide 会标出需重新审查的文件，提交时若还包含筛选外的暂存内容，会先请你确认。
- Workspace controls now show keyboard focus more clearly, and settings and Agent controls adapt to narrow panes. Retry failed chat, Git status, search and terminal script reads in place.
- 工作区控件的键盘焦点更清晰，设置和 Agent 工具栏可适应窄面板。会话恢复、Git 状态读取、搜索或终端脚本读取失败时，可在原处重试。
