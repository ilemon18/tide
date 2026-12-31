# Unreleased

- File associations are off by default. On Windows, turn them on in Settings → Files & Icons to list Tide in Default apps. Choose file types there. Upgrades restore previous defaults from available backups.
- 文件关联默认关闭。Windows 用户可在「设置 → 文件与图标」中开启，再到系统「默认应用」中选择用 Tide 打开的文件类型。升级时会根据旧版备份恢复原来的打开方式。
- Tide prompts before agents write to overlapping folders. Wait, make one turn read-only, use a separate worktree, or allow concurrent writes.
- 多个 Agent 要写入重叠目录时，Tide 会先提示。可等待、本轮只读、改用独立工作树或确认并行写入。
- Reopen a project or worktree to resume its panes, tabs, reading positions and terminal launch folders. Recovered queues stay paused and terminals wait for a manual restart.
- 切换或重开项目、工作树时恢复各自的分屏、标签、阅读位置和终端启动目录。恢复的队列保持暂停，终端需手动启动。
- In the Agent task center, compare changes across turns, save checkpoints, and restore a file or selected hunks without changing the index. Tide blocks recovery when it cannot confirm the file history.
- 在 Agent 任务中心查看跨轮净差异、创建检查点，按文件或代码块恢复，保留暂存内容。无法确认文件变更记录时会阻止自动恢复。
