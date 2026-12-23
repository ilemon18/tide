# Unreleased

- Open a pending Agent review directly from tasks or history. Browse the file list alongside the turn diff, filter to unreviewed files and undo one file after confirmation.
- 从任务中心或历史会话直接进入待审查改动。文件列表与本轮差异并排显示，支持只看未审查文件，确认后可单独撤销当前文件的改动。
- Use Alt+↑/↓ to change files and Alt+Enter to toggle review. Marking a file advances to the next outstanding change. Select changed lines to draft an explanation or refactoring request.
- 按 Alt+↑/↓ 切换文件，Alt+Enter 切换审查标记。标记后自动跳到下一个未审查文件。选中改动行，可将解释或重构请求加入当前会话草稿。
- Run selected project checks from an Agent change card or review. Track results separately from review progress, see when changes require another run, and edit failure logs before drafting a fix request.
- 从 Agent 改动卡片或审查面板运行所选项目命令。任务中心分别显示审查和验证状态，项目变化后提示重新验证。验证失败时，可以编辑日志并在原会话起草修复请求。
- Keep font weights consistent when moving Tide between displays with different pixel densities.
- 在不同像素密度的显示器之间移动 Tide 窗口时，保持字体粗细一致。
- Run independent frontend checks in parallel and streamline the frontend and Rust test workflows.
- 并行运行互不依赖的前端检查，优化前端和 Rust 测试流程。
- Open Manage context from the Agent usage ring to preview the draft, inspect attachment sizes and select duplicates. Confirm removal to change only the current draft. Compacting from the toolbar keeps unsent text and quotes.
- 从 Agent 用量圆环打开「管理上下文」，发送前可预览草稿、查看附件占用并选择重复项。确认移除只影响当前草稿。从工具栏压缩会话时，保留未发送的正文和引用。
- Keep diff pane tints stable while fast-scrolling: mirrored panes refresh their viewport before paint instead of flashing a blank slice.
- 修复差异视图快速滚动时的闪烁：同步滚动会在绘制前刷新两侧视口，不再短暂露出空白区域。
- Pause automatic sending in an Agent chat without interrupting the current turn. Reorder queued messages, send one while paused or resume a stopped queue. The task center shows paused queues. Queued resets keep newer drafts.
- Agent 会话支持暂停自动发送、调整排队顺序和单独发送一条消息。暂停不会打断当前回合，任务停止后可直接继续队列。任务中心显示队列暂停状态，排队的会话重置会保留后来输入的草稿。
- Opt in under Settings → Agent to restore unsent drafts, attachments, text selections and queued messages in the main window. Restored queues wait for you to resume them. Continue interrupted turns after confirmation or clear local copies without deleting chat history.
- 在「设置 → Agent」中开启草稿和队列恢复，重启后可找回主窗口会话的未发送内容、附件、输入框选区和排队消息。恢复后的队列等待手动继续。意外中断的任务可在确认后续接，清除本地恢复副本不影响会话历史。
