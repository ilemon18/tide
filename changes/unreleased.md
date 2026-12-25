# Unreleased

- Save As keeps the draft open if you make more edits while the file is being written.
- 另存为写入文件期间，如果继续编辑，草稿会保持打开，保留最新修改。
- On Windows, files open in the closest matching project, and terminal links handle drive paths with spaces. Moving between displays updates scaling, and AltGr typing no longer triggers app shortcuts.
- 在 Windows 上，打开文件时会选中最内层的匹配项目，终端链接支持带空格的盘符路径。跨屏移动窗口时会更新缩放比例，使用 AltGr 输入字符时不再误触应用快捷键。
- On macOS, window controls now realign during dragging to reduce flicker. Back and Forward stay visible but disabled in Agent chats.
- 在 macOS 上，拖动窗口时同步调整红绿灯位置，减少闪烁。切换到 Agent 会话时，后退和前进按钮保留在原位并禁用。
- Only Explorer shows the project name, leaving more room for Search, Source Control and Structure. Git controls line up with file status indicators, and Task Center gives long titles more space.
- 仅项目视图显示项目名，为搜索、源代码管理和结构视图留出更多空间。Git 面板右侧按钮与文件状态标记对齐，任务中心为长标题留出更多空间。
- When another app changes a file you’re editing, compare both versions side by side from the tab warning or overwrite prompt. Choose which lines to keep in each block, preview the result and apply it to the editor. Tide checks both versions again before resuming any enabled auto-save.
- 编辑中的文件在磁盘上发生变化时，可从标签页警告或覆盖提示打开「对比并合并」。并排查看两个版本，逐块选择保留编辑、采用磁盘版本或都保留。预览后应用时，Tide 会再次核对两个版本，普通文件会按原设置恢复自动保存。
- Choose Classic or Pastel file icons, or hide icons entirely. One UI 9 uses a softer red for destructive actions and errors in light mode.
- 文件图标新增「经典」和「柔彩」两种风格，也可选择「无图标」。One UI 9 浅色模式下，危险操作和错误提示改用更柔和的红色。
- Expand the changelog in Settings → About to read the installed version’s release notes, even offline.
- 在「设置 → 关于」中展开更新日志，离线也能查看当前版本的更新内容。
- Quick Open results, Git previews and editor change markers stay visible during background refreshes. Ignored, untracked files no longer show change markers.
- 后台刷新时，快速打开的结果、Git 预览和编辑器改动标记保持可见。已被 Git 忽略的未跟踪文件不再显示改动标记。
- On macOS, the zoom button stays in place when you resize a window from an edge or corner.
- 在 macOS 上，拖动窗口边缘或角落调整大小时，缩放按钮保持在原位。
