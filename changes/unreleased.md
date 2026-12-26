# Unreleased

- Opening Git Graph keeps split panes and Agent chats in place.
- 打开 Git 提交图时保留分栏布局和另一栏的 Agent 对话。
- When staged changes exceed the preview or prompt limit, the read-only Agent can inspect them in batches to draft a commit message or review the changes.
- 暂存改动超出预览或请求上限时，只读 Agent 可分批读取差异，生成提交信息或审查改动。
- Welcome gives recent project names more room and aligns paths to the right. The Getting Started section and its local tool check have been removed.
- 欢迎页为最近打开的项目名留出更多空间，路径靠右显示。移除了「快速上手」区域及其中的本机工具检测功能。
- Restarting to update restores each editor window on its previous display, including its size and position.
- 重启更新后，各编辑器窗口会回到原来的显示器，并恢复原有大小和位置。
- Removed focus mode and adjusted the corner radius of search and rename fields.
- 移除了专注模式，并调整了搜索框和重命名输入框的圆角。
- Reduced redraws when dragging files, rearranging editor and terminal tabs, and resizing panes.
- 拖动文件、调整编辑器和终端标签顺序或改变分栏大小时，减少了界面重绘。
- Use the arrow keys to navigate Settings search results and return to your last search. Parent folders help distinguish files and projects with the same name.
- 在设置中可用方向键选择搜索结果，也可返回上次搜索。文件和项目同名时会显示父目录，方便区分。
- Copy errors and warnings without dismissing them. Git status and unsaved changes stay visible while you use row and tab actions.
- 可直接复制错误和警告，通知会保持显示。操作 Git 文件行和编辑器标签时，文件状态和未保存标记仍然可见。
- Terminal controls explain when processes will end. Agent send hints identify paused queues and explain what is blocking a message.
- 终端按钮会提示哪些操作将结束进程。Agent 发送提示会标明队列暂停状态和无法发送的原因。
