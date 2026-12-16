# Unreleased

- Add an “Add folder to search” action to the explorer folder menu that appends the folder to the files-to-include box instead of replacing it; accept `;`-separated folders and globs in that box.
- 文件树文件夹右键菜单新增“叠加文件夹搜索”，将文件夹追加到“包含”输入框而不是清空已有范围；“包含”输入框支持用分号分隔多个文件夹或通配符。

- Add a Review action to the agent's latest turn changes that asks the agent to review the files changed in that turn and report concrete issues, regressions or missing tests; polish workspace controls.
- Agent 最新一轮回复的改动卡片新增 Review：让 Agent 审查本轮改动的文件，指出具体问题、回归或缺失的测试；同时打磨工作区控件。

- Look up a custom agent model's context window on demand from its endpoint in Settings rather than typing it in manually.
- 自定义 Agent 模型可在设置中按需从接口查询上下文窗口，无需手动填写。

- Unify the workspace chrome: merge the title bar into a single workspace header, move the Agent entry to the activity bar, and refresh the icon set.
- 统一工作区界面框架：标题栏合并为一层工作区顶栏，Agent 入口移至左侧活动栏，并更新整套图标。

- Use the native clipboard for editor context-menu paste to avoid the extra macOS Paste confirmation.
- 编辑器右键菜单改用原生剪贴板粘贴，避免 macOS 再次弹出 Paste 确认。

- Dim unused imports in JS/TS, Python, Rust and Java with a theme-aware gray name and hover hint; toggle in Settings → Editor → Display.

- Align Git Graph scope changes with branch tips and HEAD, locate search results directly, and keep branch click/Enter checkout separate from Right-arrow Git Graph navigation.
- Git Graph 切换筛选范围后定位到分支顶端或 HEAD，支持直接定位搜索结果；分支列表单击/回车切换，右方向键定位且保留弹窗。

- Add a Git Graph footer button to jump directly to the final result across all history pages.
- Git Graph 底部增加置底按钮，可直接跳到全部历史结果的最末尾。

- Search folders through the files-to-include input (VS Code style: `./folder`, folder names or globs) instead of a scope tag; folder paths cover their contents and may contain spaces. The empty state stays only in the results list, without a duplicate footer.
- 搜索文件夹改用“包含的文件”输入框（类似 VS Code：`./目录`、目录名或通配符），不再显示范围标签；目录路径会包含其下全部文件，并支持带空格的目录名。空结果仅在结果列表中提示，去掉底部重复的“没有匹配结果”。
- Keep the uncommitted Git Graph path continuous when checked-out HEAD falls beyond the first page.
- 当前 HEAD 超出图的首屏时，未提交工作区连线仍保持连续。
