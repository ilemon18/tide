# Unreleased

- Remove the redundant header titles from agent composer pickers.
- 移除 Agent 输入框选择器里多余的标题。
- The macOS menu bar tracks one row per open agent chat tab; closing a tab clears its row.
- macOS 菜单栏按打开的 Agent 会话标签显示任务，每个标签一行；关闭标签会清除对应行。
- Clickable directory paths in Agent replies open in the system file manager.
- 点击 Agent 回复中的目录路径可直接在系统文件管理器中打开。
- Unify dialogs, popovers and anchored overlays under one shared primitive with consistent focus, stacking and dismissal; queue session resets and restarts behind active agent work; harden update startup and keep automatic update checks quiet on success and failure.
- 弹窗、浮层与锚定弹出层统一使用共享组件，焦点、层级与关闭行为一致；会话重置／重启在活跃的 Agent 任务之后按顺序执行；加固更新启动流程，自动更新检查成功或失败时不再打扰。
- Remove the file-tree folder open/close animation.
- 移除文件树文件夹展开／收起动画。
