# Unreleased

- Skip all Git hooks for Tide-managed amend, rebase, merge, cherry-pick and revert operations; keep normal hooks for direct commits.
- Tide 发起的 amend、rebase、merge、cherry-pick 和 revert 操作跳过全部 Git hooks；直接提交仍按原配置运行 hooks。
- Give every window state one in-flow caption row, keep Windows/Linux window buttons clear of tab actions, and collapse narrow-pane secondary tab actions into a menu.
- 为所有窗口状态统一使用布局内的标题行，避免 Windows/Linux 窗口按钮与标签操作重叠，并在窄窗格中把次要标签操作收进菜单。
- Center the project badge over the activity rail, carry the rail divider through the project row, and align the project label with the file tree.
- 将项目徽标居中于活动栏上方，把活动栏分割线延伸到项目行，并让项目名称与文件树对齐。
- Animate explicit folder open/close in the file tree and tighten lightweight mode's responsive memory budgets, terminal/Agent caches and background scheduling.
- 为文件树的显式文件夹展开与收起增加动效，并收紧轻量模式下的响应式内存预算、终端／Agent 缓存和后台调度。
- Keep file-tree folder clicks responsive while motion is active, allowing a quick second click to collapse immediately.
- 文件树动效播放时保持文件夹单击可靠，快速再次单击可立即收起。
- Show file and folder actions in the project header only while Explorer is active.
- 仅在资源管理器处于活动状态时，在项目栏中显示文件与文件夹操作。
- Unify neutral light theme surfaces around `#F2F2F0`: use white chrome, warm off-white panels, and lighter hover,
  selected and pressed fills across Tide, Light Modern, Light, GitHub Light, One Light and Xcode Light.
- 将中性浅色主题的表面灰色统一到 `#F2F2F0` 附近：Tide、Light Modern、Light、GitHub Light、One Light 与 Xcode Light
  改用白色框架、暖白面板以及更浅的悬停、选中与按下背景，同时保留各自强调色和彩色选区。
- Speed up the macOS menu-bar Loading icon cycle slightly while preserving its 16-frame animation.
- 略微加快 macOS 菜单栏 Loading 图标的转动速度，同时保留原有的 16 帧动画。
- Move the favorite-files add action beside the search field and make it a compact icon button.
- 将常用文件弹窗的添加按钮移到搜索框右侧，并改为紧凑图标按钮。
