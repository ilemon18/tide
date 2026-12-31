# Changelog

Generated from release tags and commit ranges. Missing version tags are not invented.

## v0.0.72 — 2026-12-31

- File associations are off by default. On Windows, turn them on in Settings → Files & Icons to list Tide in Default apps. Choose file types there. Upgrades restore previous defaults from available backups.
- 文件关联默认关闭。Windows 用户可在「设置 → 文件与图标」中开启，再到系统「默认应用」中选择用 Tide 打开的文件类型。升级时会根据旧版备份恢复原来的打开方式。
- Tide prompts before agents write to overlapping folders. Wait, make one turn read-only, use a separate worktree, or allow concurrent writes.
- 多个 Agent 要写入重叠目录时，Tide 会先提示。可等待、本轮只读、改用独立工作树或确认并行写入。
- Reopen a project or worktree to resume its panes, tabs, reading positions and terminal launch folders. Recovered queues stay paused and terminals wait for a manual restart.
- 切换或重开项目、工作树时恢复各自的分屏、标签、阅读位置和终端启动目录。恢复的队列保持暂停，终端需手动启动。
- In the Agent task center, compare changes across turns, save checkpoints, and restore a file or selected hunks without changing the index. Tide blocks recovery when it cannot confirm the file history.
- 在 Agent 任务中心查看跨轮净差异、创建检查点，按文件或代码块恢复，保留暂存内容。无法确认文件变更记录时会阻止自动恢复。

- fix(windows): make file associations opt-in and undo legacy defaults (6046423)
- feat: guard agent writes, add task review and restore project sessions (4645965)
- fix(agent): type write conflicts and isolate recovery test state (8502fb4)

## v0.0.71 — 2026-12-31

- Added Lua syntax highlighting in the editor and Git diffs.
- 编辑器和 Git 差异视图新增 Lua 语法高亮。

- Chat history now hides untitled chats with no messages and skips them during bulk deletion.
- 历史会话列表会隐藏没有标题和消息的空会话，批量删除时也会跳过这些会话。

- Vertical scrollbars now sit flush with the right edge of sidebar lists.
- 侧边栏列表的纵向滚动条现在贴齐右边缘。

- The New File button keeps its color when clicked. The first untitled tab has no number, and new tabs reuse available numbers.
- 点击新建文件按钮时，加号颜色保持不变。第一个未命名标签不带序号，后续新建标签会复用空闲序号。

- Search project symbols, find implementations, follow call chains and preview refactors with a supported language server.
- 使用支持这些功能的语言服务器，可搜索项目符号、查找实现、追踪调用链并预览重构。

- Switch between scratch files, filter JSON and CSV previews, and follow large logs without loading the entire file.
- 可切换临时文件、筛选 JSON 和 CSV 预览内容，或跟随大日志的最新输出，无需加载整个文件。

- Open a file at a specific line and column with `tide path:line:column`. Relative paths now resolve from the calling directory even when Tide is already running.
- 用 `tide 路径:行:列` 打开指定位置。即使 Tide 已在运行，相对路径也会按执行命令的目录解析。

- Paste multiple images into a chat and review thumbnails above the draft. Click a thumbnail to open the full image or hover to remove it.
- 聊天框支持一次粘贴多张图片。缩略图显示在草稿上方，点击可查看大图，悬浮可移除。

- The reasoning slider now shows the levels available for the selected model. For custom providers, look up supported levels or enter them manually.
- 推理强度滑块会按所选模型显示可用档位。使用自定义服务时，可查询支持的档位或手动填写。

- Fixed inconsistent voice settings after failed key changes and blocked recordings after a failed retry. If a transcript cannot be inserted, it stays available to copy or insert later.
- 修复了密钥修改失败后语音设置不一致、转写重试失败后无法再次录音的问题。转写文本插入受阻时会保留，可复制或稍后插入。

- feat: highlight Lua syntax and hide blank chats from history (3d2003a)
- fix(ui): align sidebar scrollbars and refine untitled tab creation (ddf2eee)
- feat(editor): expand code navigation and add data and log viewers (1374f95)
- feat(agent): add thumbnails, detect reasoning levels and fix dictation (e4d3f9d)
- fix(agent): use theme scrims for image attachment thumbnails (295640d)

## v0.0.70 — 2026-12-29

- On macOS, ⌘W closes the active tab instead of the project window.
- 在 macOS 上，⌘W 现在会关闭当前标签，保留项目窗口。

- Unified control icon sizes and removed the local history shortcut from the status bar.
- 统一了控件图标尺寸，移除了状态栏中的本地历史快捷入口。

- Removed duplicate switches from the Settings sidebar. Labels stay on the left and controls align to the right even when options wrap.
- 移除了设置侧栏中重复的开关。标题和说明靠左，选项换行后仍靠右对齐。

- fix(ui): preserve macOS project windows on Cmd+W and align icon sizes (7cfbff7)
- fix(settings): remove sidebar switches and right-align wrapped controls (c9beb26)

## v0.0.69 — 2026-12-29

- Fixed a macOS crash when WebKit cancelled a request as Tide finished responding.
- 修复了 macOS 上 WebKit 在 Tide 完成响应时取消请求可能导致的闪退。

- Double-tap Shift to search files, current-file symbols, commands, project text, Git commits and chat titles. Select text in the editor to start with that query.
- 双击 Shift 搜索文件、当前文件符号、命令、项目文本、Git 提交和会话标题。打开全能搜索时可直接使用编辑器中的选中文本。

- Enable language services, diagnostics, tests and run configurations per project in Settings.
- 在设置中按项目启用语言服务、问题诊断、测试和运行配置。

- Turn off Git integration or new terminal sessions in Settings. Existing terminal sessions stay accessible.
- 可在设置中关闭 Git 集成或禁止新建终端会话。已有终端会话仍可使用。

- MCP connection URLs no longer contain access tokens. Copied client configurations use an authorization header.
- MCP 连接地址不再包含访问令牌。复制的客户端配置通过请求头传递令牌。

- The Start page shows parent folders beside recent projects without hover tips. Long paths keep the last folders visible.
- 开始页在最近项目旁直接显示父目录，不再悬停提示路径。空间不足时优先显示路径末尾。

- Larger status bar text, icons and buttons make controls easier to read and select.
- 放大状态栏文字、图标和按钮，方便阅读和点击。

- The Start page no longer shows a Git badge beside the current project. The Source Control filter has a clearer focus outline.
- 开始页不再显示当前项目旁的 Git 标记。源代码管理筛选框获得焦点时，边框更清晰。

- fix: handle WebKit cancellations and preserve prior chats on macOS (fbaf8ff)
- feat: add Search Everywhere and opt-in project development tools (56a1fb8)
- fix(ui): show recent project paths inline and enlarge status controls (9ff4938)
- fix(ui): refine Git panel controls and remove the current project badge (0bfaa88)
- test(search): expose openAt in the tab store mock (3fb298e)

## v0.0.68 — 2026-12-29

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

- fix(windows): launch the update installer directly (a2fdc17)
- feat: improve editor navigation, search and Git review (4aeceeb)
- feat: add local history, review notes, service tools and Git worktrees (2386ab3)
- fix(updates): show copyable failure details on macOS and Windows (97beca8)
- feat(mcp): add an opt-in local server for agent collaboration (e6099cb)
- fix(ui): adjust Windows project bar and hide Structure by default (ee46c75)

## v0.0.67 — 2026-12-28

- Change dictation models from the microphone menu and keep unfinished settings when switching tabs. Optional live previews send audio clips during recording and may cost extra.
- 从麦克风菜单切换语音转写模型，切换标签页时保留未填完的设置。开启「边说边预览」后，录音期间会分段上传音频，可能产生额外费用。
- The recording bar shows elapsed time and the active model. After a network error or confirmed rate limit, retry transcription within 60 seconds without recording again.
- 录音栏显示已录时长和当前模型。遇到网络错误或服务明确提示限流时，60 秒内可用原录音重试转写。
- Long Agent chats can keep saving beyond 8 MiB. Older Tide versions cannot open a chat once Tide saves it in segments.
- Agent 长对话超过 8 MiB 后仍可继续保存。对话转为分段存储后，旧版 Tide 无法打开该对话。
- Chat links open in your default browser when the built-in browser is off. Opening a binary file or a file over the editor’s size limit reveals it in your file manager.
- 关闭内置浏览器后，聊天链接会用系统默认浏览器打开。打开二进制文件或超过编辑器读取上限的文件时，Tide 会在系统文件管理器中定位该文件。
- In Source Control, clicking the space beside the branch name no longer opens the branch menu.
- 在源代码管理中，点击分支名旁的空白区域不再打开分支菜单。
- Git settings open in a separate tab for each repository. Switching tabs preserves unfinished edits to your identity and remotes.
- 每个仓库的 Git 设置都在独立标签页中打开。切换标签页时，未保存的身份和远程仓库设置会保留。
- Find commit history and other commit options under More. Hover over a line to see its author and changes while commit details load.
- 在「更多」中查看提交历史和其他提交选项。悬停查看行作者和改动时，无需等待提交详情加载完成。
- Remove recent projects and favorite files from the Start page without deleting anything on disk.
- 可从开始页移除最近项目和常用文件，磁盘上的文件和文件夹会保留。
- On macOS, open Settings → Menu Bar to choose whether to show agent progress, open project windows and frequently used files.
- 在 macOS 上，前往「设置 → 菜单栏」，分别选择是否显示智能体进度、已打开的项目窗口和常用文件。
- On Windows, you can rename files by changing only the letter case. Git graph operations are faster.
- 在 Windows 上，重命名文件时可以只改字母大小写。Git 提交图操作也更快了。

- feat(voice): add live previews and improve dictation controls (f98036f)
- fix: segment long chats and add browser and file manager fallbacks (eff182d)
- feat(ui): add Git settings tabs and a macOS Menu Bar settings page (8c683cc)
- ci(release): skip branch builds and package only on version tags (6942b83)
- fix(windows): collect the latest debug installer, allow case-only renames and speed up Git graph operations (2f287b6)
- docs(release): note Windows case-only renames and Git graph improvements (a5fd0e7)

## v0.0.66 — 2026-12-27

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
- In Source Control, hovering over a modified file hides its M badge to make room for actions. Conflict badges stay visible.
- 在源代码管理中，鼠标悬停在已修改的文件上时，M 标记会让出空间显示操作按钮。冲突标记始终可见。
- Scrolling up in Agent chat keeps your reading position as replies arrive. Scrolling through Git history no longer redraws the selected commit details.
- 在 Agent 对话中向上翻阅时，新回复不会打断阅读。滚动 Git 历史记录时，已选提交的详情不再重复渲染。

- fix(ui): fix tab activation, file dragging and narrow pane layouts (76309f8)
- feat: add Agent dictation, audio playback and editor navigation (13bd001)
- perf(ui): speed up welcome windows and session restore (890c32e)
- perf: reduce workspace refresh work and fix Agent compaction limits (20b5471)
- perf: parallelize release builds and speed up local checks (2136466)
- fix(ui): preserve chat scroll position and reuse Git commit details (9845f95)

## v0.0.65 — 2026-12-26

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
- The status bar keeps the theme picker and other actions visible in narrow windows. Scroll horizontally to reach them.
- 窗口较窄时，主题选择器和其他操作仍在状态栏中，可横向滚动查看。
- Tooltips preserve file names and paths as written. Clearing a search with no matches returns focus to the search field.
- 工具提示会原样显示文件名和路径。搜索无结果时，清空搜索会让焦点回到搜索框。
- Settings adapt to narrower panels. Language and icon theme grids use fewer columns, and model controls wrap so the input fields stay readable.
- 设置面板变窄时，语言和图标主题会减少列数，模型操作按钮会换行，为输入框留出空间。
- When you scroll up in an Agent chat, new content and reply completion indicators appear without moving your reading position.
- 在 Agent 对话中向上翻阅时，新内容和回复完成提示会出现，阅读位置保持不变。
- Fixed an error when opening tab search. Files with the same name show their paths in the results.
- 修复了打开标签搜索时报错的问题。搜索结果会显示同名文件的路径。

- fix(ui): preserve window and pane layouts and handle large staged diffs (93e2844)
- perf(ui): reduce redraws during drag and pane resize (57c3b52)
- feat(ui): improve settings search and clarify workspace actions (3f27521)
- refactor(ui): unify workspace controls and simplify the status bar (3189158)
- fix(ui): adapt settings to narrow panels and preserve chat scroll position (0eeffbb)

## v0.0.64 — 2026-12-25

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
- Search open tabs or the current Agent chat, enter focus mode, and review recent notifications. Filter modified settings to reset individual preferences.
- 支持搜索已打开的标签页或当前 Agent 对话、进入专注模式和查看最近通知。设置中可筛选已修改的选项并逐项重置。
- Turn on background task sounds in Settings → Agent and choose whether to hear completion, input requests or failures. Sounds are off by default.
- 在「设置 → Agent」中开启后台任务提示音，可分别选择任务完成、需要确认和失败时是否播放。默认关闭。
- Load large diffs on demand and request Git history for an individual line. Markdown previews preserve README alignment and image sizes. Reopening the terminal keeps its view in place.
- 可按需加载大型差异，单独查询某行的 Git 历史。Markdown 预览保留 README 的对齐方式和图片尺寸。重新打开终端时保留原有视图。
- Large dialogs and search panels keep a minimum height when content is sparse. Compare and Merge keeps the same height throughout loading and review.
- 大型弹窗和搜索面板在内容较少时保留最小高度。「对比并合并」从加载到查看结果始终保持相同高度。

- fix: handle Windows paths, scaling and AltGr and preserve Save As edits (7412b4d)
- fix(ui): stabilize macOS window controls and sidebar navigation (f413848)
- feat(editor): compare and merge external file changes by block (20c69cb)
- feat(ui): add file icon themes and offline release notes (b3b508e)
- feat(ui): add workspace controls and chat search and refresh the site (31fe84e)
- feat(ui): add task sounds and improve diff, Markdown and terminal views (9ec402e)
- fix(ui): stabilize the height of task dialogs and quick panels (53207b2)

## v0.0.63 — 2026-12-25

- On macOS, the project badge sits beside the native window controls. The controls align with the project name and file tree when the sidebar is open.
- 在 macOS 上，项目徽标移至原生窗口按钮旁。展开侧栏时，红绿灯与项目名和文件树左侧对齐。
- Sync from Source Control or the status bar and see incoming and outgoing commit counts. Pull, Push and Fetch remain available in the repository menu.
- 在源代码管理面板或状态栏同步仓库，查看待拉取和待推送的提交数。仍可在仓库菜单中单独拉取、推送或获取更新。
- Back and Forward skip Agent chats and preserve editor history. Remove recent projects from Welcome without opening them.
- 后退和前进会跳过 Agent 会话，保留编辑器导航历史。可直接在欢迎页移除最近项目记录，无需打开项目。

- feat(ui): refine workspace navigation and unify Git sync controls (a3cae49)
- test(welcome): match favorite file buttons by filename (df8b5e4)

## v0.0.62 — 2026-12-24

- Fixed the editor error when showing the file’s Git blame summary. Screen readers now announce the name and task count for each Agent task filter.
- 修复了显示文件顶部 Git 归属信息时的编辑器报错。读屏软件现在可以读出 Agent 任务筛选项的名称和任务数量。
- Open Git from the latest Agent reply to review files from that turn and stage individual lines. Tide flags files that need another look and asks before including other staged files in a commit.
- 从 Agent 本轮改动卡片前往 Git，筛选涉及的文件并逐行暂存。Tide 会标出需重新审查的文件，提交时若还包含筛选外的暂存内容，会先请你确认。
- Workspace controls now show keyboard focus more clearly, and settings and Agent controls adapt to narrow panes. Retry failed chat, Git status, search and terminal script reads in place.
- 工作区控件的键盘焦点更清晰，设置和 Agent 工具栏可适应窄面板。会话恢复、Git 状态读取、搜索或终端脚本读取失败时，可在原处重试。
- Open Task summary in an Agent chat to trace edits across turns, inspect recorded diffs and see review and verification results. Copy the summary locally or edit it before sending it to AI in a new read-only chat.
- 在 Agent 会话顶部打开「任务总结」，按文件或轮次回看改动、差异和审查状态，查看近期验证结果。可直接复制开发总结，也可编辑后发送到新的只读会话，让 AI 归纳成果和待处理事项。
- Tide reopens project and blank editor windows after an in-app update.
- 应用内更新重启后，Tide 会重新打开更新前的项目窗口和空白编辑器窗口。
- In Agent tasks, mark all remaining files in a turn as reviewed without opening the chat. Verification results stay unchanged.
- 在 Agent 任务中心，无需打开会话即可将本轮剩余文件全部标为已审查。验证结果保持不变。
- Fixed an intermittent macOS issue where the window controls moved out of alignment with the sidebar toggle.
- 修复了 macOS 窗口红绿灯与侧边栏折叠按钮偶尔不对齐的问题。
- Choose light and dark versions of Liquid Glass and One UI 9 independently. Tide restores the matching palette at startup when following the system appearance.
- 液态玻璃和 One UI 9 均提供亮色与暗色版本，可分别设置。跟随系统时，Tide 启动后会直接显示与系统外观匹配的配色。
- Diff line numbers now match the editor size. Git file status letters align in one column, and skill source labels no longer show a decorative dot.
- 差异视图的行号字号与编辑器保持一致，Git 文件状态字母按列居中对齐，技能来源标签移除了装饰圆点。
- Search settings and jump to a matching control. Use the arrow keys to navigate editor tabs, terminal tabs and search results, or to resize a focused pane divider. Double-click a divider to restore its default position.
- 在设置中搜索并跳转到对应选项。用方向键切换编辑器和终端标签、浏览搜索结果，或调整已聚焦的分隔条。双击分隔条可恢复默认位置。
- Agent send hints now reflect queued messages and pending decisions. Git explains when a commit needs staged changes or a message. Notifications stay visible while a button has keyboard focus.
- Agent 发送提示会随排队状态和待确认事项变化。Git 会提示是否需要暂存更改或填写提交信息。键盘焦点停留在通知按钮上时，通知会保持显示。

- feat(agent): review turn files in Git and confirm mixed commits (09fdaec)
- feat(ui): refine workspace controls and retry failed reads (a92f8f9)
- feat(agent): summarize changes and verification across chat turns (8db0d72)
- feat: restore windows after updates and add one-click task review (5c0f29b)
- fix(macos): keep traffic lights aligned with the sidebar toggle (7a05436)
- feat(theme): add Liquid Glass and One UI 9 light and dark themes (2f94859)
- feat(ui): add settings search and improve keyboard navigation (b89eaba)
- fix: stabilize release tests and trim archived notes (4ca06c0)

## v0.0.61 — 2026-12-24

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

- feat(ui): refine blame summary, dialogs and editor chrome (11b60f6)
- feat(agent): filter, search and navigate open tasks (cc05c34)
- feat(agent): protect unsent work and retry failed recovery saves (2f339b8)
- feat(agent): prioritize unsent work in multi-chat recovery (a98fa36)
- fix: move blame summary to state field and label filters (04021bd)

## v0.0.60 — 2026-12-23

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
- Open up to four favorite files from the macOS menu bar, ordered by latest edit and opened in the frontmost project window. Delete local non-current branches from the branch menu, refine Git decorations and panel spacing, and avoid forced editor parsing on caret moves or redundant inline-blame rebuilds.
- macOS 菜单栏可从常用文件中显示最近编辑的 4 个文件，并在最前面的项目窗口打开。分支菜单可删除非当前本地分支，同时优化 Git 状态配色与面板间距；移动光标时避免强制解析编辑器语法树或重复重建行内 blame。
- Arrange toast actions below the message, keep model-picker focus stable when opened by pointer, and tune light and dark elevation shadows.
- 通知操作按钮移至消息下方，鼠标打开模型选择器时保持焦点稳定，并分别调整浅色和深色主题的浮层阴影。

- feat(agent): review turn diffs file by file and draft follow-ups (58087b9)
- perf: speed up frontend, Rust and verification pipelines (f30135e)
- fix(ui): stop low-DPI scaling from changing font weights (32e0ca4)
- feat(agent): run project checks and draft fixes from failure logs (d89d9fa)
- feat(agent): preview and clean up draft context before sending (8b1610a)
- feat(ui): refine menu-bar favorites, git panel and editor interactions (295d489)
- feat(agent): pause, resume and reorder queued messages (bb03719)
- feat(agent): recover unsent work and resume interrupted tasks (ad5da22)
- fix: resolve release check blockers and document UI updates (90abca0)

## v0.0.59 — 2026-12-23

- Remove the remaining 4px vertical offset between the macOS traffic lights and the caption-row sidebar toggle.
- 消除 macOS 红绿灯与标题栏侧栏按钮之间剩余的 4px 纵向偏移。
- Restore the active project file, tab order, caret, pins and line wrapping on restart. Enable crash recovery to reopen unsaved project text as separate local copies.
- 重启后优先恢复当前项目文件，保留标签顺序、光标位置、固定状态和自动换行设置。开启异常退出恢复后，可将未保存的项目文本恢复为独立副本。
- Find shortcut hints on the welcome page and check which local development tools Tide can find.
- 欢迎页新增快速上手指南，可查看常用快捷键，按需检测本机开发工具。
- Quick Open limits Git output, reuses sorted file paths and searches large projects in batches. Changing the query cancels the previous search.
- 快速打开按上限读取 Git 文件列表，复用已排序的路径。大项目分批搜索，修改关键词后取消上一次搜索。
- Terminal output stays in its own window. On Windows, Tide adjusts how much log output it processes at once and reuses rows while scrolling through Git Graph.
- 终端输出仅发送到所属窗口。Windows 下，终端会根据处理耗时调整每批日志量，滚动 Git 提交图时会复用已渲染的行。
- Tide reuses the code outline when you move the caret and groups directory refreshes when many files change together.
- 移动光标时复用代码大纲，大量文件同时发生变化时合并刷新相关目录。
- Open Agent tasks from the status bar to see which chats need input, failed or have changes to review. Jump to the relevant reply and check elapsed time and file counts.
- 从状态栏打开 Agent 任务中心，查看等待确认、失败和待审查的会话，直接跳到对应回复，并查看耗时和改动文件数。
- Mark individual files as reviewed without changing undo selection. Turn background task alerts on or off in Agent settings.
- 逐个标记已审查的文件，不影响撤销选择。可在 Agent 设置中开关后台任务提醒。
- Archive Agent conversations and restore them from the archive. Clearing unarchived history keeps archived, open and running chats.
- Agent 会话支持归档和取消归档。清理未归档历史时会保留已归档、当前打开和正在运行的会话。
- Fork a chat from your own message and choose a target for `/review`, `/test` or `/explain` before sending.
- 可以从自己发送的消息分叉会话，也可以在发送 `/review`、`/test` 或 `/explain` 前选择操作范围。
- Switch project windows and open frequently used files from the compact macOS menu bar. Both sections can be hidden in Agent settings.
- macOS 菜单栏支持切换项目窗口、打开常用文件，可在 Agent 设置中分别隐藏这两项。
- Sharpen text and borders on low-DPI displays and resolve bare inline-code filenames in Agent replies.
- 在低 DPI 显示器上锐化文字与边框，并解析 Agent 回复中仅含文件名的行内代码链接。

- feat(agent): archive chat history conversations (8072617)
- feat: add agent user message actions and fix macOS caption alignment (bb245d9)
- feat(menu-bar): add compact button, window and frequent-file sections (086686a)
- feat(ui): refine agent pickers, menu-bar rows and workspace chrome (4c2a76b)
- feat(agent): add prompt command choices and prune unused i18n keys (ac8d8b5)
- feat(workspace): add crash recovery and improve Windows responsiveness (bec5821)
- feat(agent): add task center, background alerts and file review tracking (6ba58e4)
- fix(ui): sharpen low-DPI rendering and resolve bare file links (ff5d572)
- fix: stabilize release checks and cached state (06922aa)

## v0.0.58 — 2026-12-22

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

- feat(ui): unify overlays and harden agent and update flows (bd22b87)
- feat(agent): open reply folders in system file manager (e085ad8)
- fix(ui): remove file-tree open/close animation (0759e27)
- fix(agent): tie menu-bar tasks to open chat tabs (dd39f5b)
- fix(agent): remove composer picker header titles (eda2077)
- docs(changelog): note overlay, agent, menu bar and picker changes (4f08aa2)

## v0.0.57 — 2026-12-21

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

- fix(git): suppress hooks during history rewrites (0ea7356)
- fix(git): align hooks for history integrations (b49fb17)
- fix(git): limit automatic hook suppression to amend and rebase (e0b63a1)
- fix(git): skip hooks when integrating existing commits (fa06aeb)
- feat(ui): refine chrome, tree motion and lightweight mode (78d137e)
- feat(ui): unify model reasoning picker and refine tree and Git actions (5d9c99e)
- docs(ai): compact routed context and add maintenance skill (6d0d8f9)
- feat: add macOS Agent menu bar and polish workspace UI (f651722)
- fix(ui): repair lightweight budget limits and align test expectations (c7a9489)

## v0.0.56 — 2026-12-18

- Align the caption-row controls and status-bar update badge, remove the Agent user-turn shadow, and soften Agent conversation blocks in light themes.
- 对齐标题栏控件和状态栏更新徽标，移除 Agent 用户消息的阴影，并减淡亮色主题下 Agent 对话中的块状背景。
- Find the active Codex or Claude CLI and inherit missing login-shell credentials when Tide starts from the desktop; keep reasoning levels model-specific and repair stale values before sending.
- Tide 从桌面启动时可识别 Codex 或 Claude CLI 并补齐登录 Shell 中缺失的认证配置；推理强度按模型校准，发送前修复旧设置。

- style(ui): polish chrome alignment and agent surfaces (cc3eb9e)
- fix(agent): harden CLI discovery and execution (3dc48ed)

## v0.0.55 — 2026-12-18

- Collapsing the sidebar now hides the whole navigation card, including the activity rail, and the fixed caption-row toggle restores it. Source Control drops its separate title row so branch controls start at the top of the sidebar.
- 收起侧栏时一并隐藏整个导航卡片（含活动栏），用标题栏中固定的切换按钮恢复；源代码管理去掉独立标题行，分支控件直接位于侧栏顶部。
- Turn off the editor's right-edge symbol ruler under Editor → Display; it stays on by default.
- 可在“编辑器 → 显示”中关闭编辑器右侧的符号刻度，默认开启。
- Inspect recent terminal errors, jump to source lines and edit the output before asking a read-only agent for help.
- 在终端查看最近的报错，点击文件位置跳转到代码行，删除敏感信息后可让只读 Agent 分析。
- Preview package scripts, save project commands locally and run them in a new terminal.
- 预览项目脚本、收藏常用命令，在新终端中运行或重新执行。
- Recall searches in the current window, save project filters and exclude individual files from search results and replacements.
- 在当前窗口回看搜索记录，按项目保存搜索范围，临时从搜索结果和替换操作中排除指定文件。
- Open project file references in Agent replies at the indicated line. Slash commands now open after IME input.
- 点击 Agent 回复中的项目文件路径可跳转到指定行。使用输入法输入斜杠后也能打开命令菜单。
- Clear other conversations while keeping open and active Agent chats.
- 批量清理历史时，保留已打开和运行中的 Agent 会话。
- Find commit identity, the remote repository and Git settings in the Source Control menu. Click memory usage in the status bar to open settings.
- 在源代码管理的更多菜单中切换提交身份、查看远程仓库或打开 Git 设置。点击状态栏内存用量可打开设置。
- Filter Agent history by task status and see how many files from the latest reply still need review.
- 在 Agent 会话历史中按任务状态筛选，查看最近一次回复中还有几个文件待审查。
- Search prompts and replies in the current project and jump to the latest match in each conversation.
- 在当前项目内搜索提问和回复，点击结果跳转到会话中最近一次匹配的消息。
- Remember the agent, provider, model and reasoning effort for each project without changing global defaults.
- 可为不同项目分别记住 Agent、服务商、模型和推理强度，保留全局默认设置。

- feat(workspace): add terminal diagnostics, commands and search shortcuts (9d66979)
- feat(ui): streamline agent, Git and settings interactions (cb30dbc)
- fix(agent): keep open and active chats on bulk delete (0321a46)
- feat(agent): add task filters, message search and project defaults (235be10)
- feat(editor): add symbol ruler visibility setting (08c9bf9)
- feat(ui): simplify collapsed navigation and Source Control (35b2ddf)
- docs(changelog): note collapsed navigation and Source Control changes (0b9475a)
- test(ui): check sidebar visibility by class token (bf25e49)

## v0.0.54 — 2026-12-18

- Fix Windows Git Actions compilation and include the Actions icon in manifest and prompt-catalog checks.
- 修复 Windows 下 Git Actions 编译失败，并将 Actions 图标纳入清单与提示词目录校验。

- Use white navigation and activity-bar surfaces across neutral light themes while preserving tinted palettes and raised panels.
- 中性浅色主题的文件树与活动栏统一使用白色背景，同时保留有色主题与抬升面板的原有配色。
- Use white popup surfaces across neutral light themes while preserving tinted and dark theme surfaces.
- 中性浅色主题的下拉、悬浮卡片、通知与弹窗统一使用白色背景，保留有色主题与深色主题的原有配色。
- Open a file on the Agent changes card to see what changed during that turn, even after later edits. Start a read-only review and return to the same card to undo selected files.
- 点击 Agent 改动卡片中的文件，查看本轮开始到结束时的差异，后续编辑不会混入。只读审查后，仍可回到原卡片勾选文件撤销。
- Undo stops if a selected file has unsaved edits or its content or staging state has changed since the turn ended. Deselect that file to undo the rest.
- 如果所选文件有未保存的编辑，或本轮结束后内容、暂存状态发生变化，Tide 会暂停撤销并指出冲突文件。取消勾选该文件后，可继续撤销其他改动。
- Preview image attachments in a dialog and turn pasted-text blocks back into editable text in the agent composer; align workspace surfaces with the navigation palette and send file-tree deletes straight to the system Trash.
- Agent 输入框支持弹窗预览图片附件、把粘贴文本块转回可编辑文本；工作区界面与导航调色板对齐，文件树删除直接移到系统废纸篓。
- Collapse the sidebar to make room for your editor. The activity bar stays visible, and reopening the sidebar restores its width and selected view.
- 收起侧边栏可以为编辑器留出更多空间。活动栏仍然可用，重新展开时会恢复原来的宽度和选中的视图。
- Click Source Control to open its panel and Git Graph; leaving Graph restores your previous split and focused tab.
- 点击侧栏源代码管理可打开 Git 面板和提交图；离开提交图时恢复原来的分栏与焦点。
- Configure Tide Git Actions and environment variables, then follow live output until each script completes.
- 配置 Tide Git Actions 和环境变量，运行脚本后可查看实时输出并等待执行完成。
- Configure Tide-owned Git Action triggers and project environments that survive project renames; runs stay busy until completion and fail after five minutes.
- 配置由 Tide 独立保存的 Git Actions 触发器与项目环境变量；项目改名后配置仍可用，执行期间保持忙碌，五分钟超时自动失败。
- Anchor trigger prompts to the Actions icon with a centered arrow; close them through Run, Cancel or timeout.
- 触发器提示框跟随 Actions 图标并居中对齐箭头；点击运行、取消或等待超时即可关闭。
- Use Back and Forward in the tab bar to revisit files and reading positions. Customize both shortcuts and the sidebar toggle in Settings.
- 用标签栏的后退、前进按钮回到之前的文件和阅读位置。可在设置中自定义前进、后退和切换侧栏的快捷键。
- Generate an editable commit message from staged changes and recent commit titles, or ask the Agent to review the staged diff. Tide checks the staged changes again before applying a suggestion. You decide when to commit.
- 在源代码管理中，根据暂存差异和最近的提交标题生成提交信息，或让 Agent 只读审查暂存区。采用建议前会再次核对暂存内容，提交仍由你确认。
- Open the pull summary in Source Control to see incoming commits and changed files. Inspect the diff, jump to Git Graph or request an AI summary of the commit titles and file paths.
- 拉取后可在源代码管理中查看新增提交和变更文件，逐个对比差异、跳转到提交图，或主动让 AI 根据提交标题和文件路径总结本次更新。

- feat(git): draft commits, review staged changes and summarize pulls (a471a30)
- fix(ci): resolve Windows and icon checks (586b2a0)

## v0.0.53 — 2026-12-18

- style(ui): use white chrome and popups in light themes (4a35840)
- feat(agent): preview turn diffs and guard selective undo (6f607c3)
- feat(git): add user-defined Git Actions (7af143f)
- feat(git): add operation triggers for Git Actions (a09c2fd)

## v0.0.51 — 2026-12-17

- Preview image attachments in a dialog and turn pasted-text blocks back into editable text in the agent composer; align workspace surfaces with the navigation palette and send file-tree deletes straight to the system Trash.
- Agent 输入框支持弹窗预览图片附件、把粘贴文本块转回可编辑文本；工作区界面与导航调色板对齐，文件树删除直接移到系统废纸篓。
- Collapse the sidebar to make room for your editor. The activity bar stays visible, and reopening the sidebar restores its width and selected view.
- 收起侧边栏可以为编辑器留出更多空间。活动栏仍然可用，重新展开时会恢复原来的宽度和选中的视图。
- Open Source Control without changing your editor layout. Open Git Graph beside the branch name and return to your previous split and focused tab when you leave the graph.
- 打开源代码管理时保留编辑区布局。点击分支名旁的按钮可打开 Git 提交图，离开时恢复原来的分栏和焦点。
- Use Back and Forward in the tab bar to revisit files and reading positions. Customize both shortcuts and the sidebar toggle in Settings.
- 用标签栏的后退、前进按钮回到之前的文件和阅读位置。可在设置中自定义前进、后退和切换侧栏的快捷键。

- feat(ui): add a collapsible workspace sidebar (17347b8)
- feat(workspace): restore Git Graph splits and add navigation history (f311814)
- feat(ui): add agent attachment controls and align workspace UI (8b77998)
- docs(changelog): note attachment controls and workspace UI polish (68b5e57)
- fix(ui): repair pasted-text edit action and stabilize UI tests (68a7fb8)

## v0.0.50 — 2026-12-17

- Tighten the workspace shell frame spacing to 4px so top-level cards sit closer to the window edges and to each other.
- 工作区外壳框架间距收紧到 4px，顶层卡片与窗口边缘及彼此之间更紧凑。

- style(ui): tighten shell card spacing (0203e79)
- docs(changelog): note tighter shell card spacing (95be8a2)

## v0.0.49 — 2026-12-16

- Stabilize turn-undo snapshot tests on filesystems with coarse timestamp resolution.
- 稳定粗粒度时间戳文件系统上的 turn undo 快照测试。

- fix(git): stabilize turn undo snapshot test (bef8758)

## v0.0.48 — 2026-12-16

- Improve interactive rebase editing with newest-first commit rows, group-aware squash/drop/move actions, editable squash summaries, and size checks before execution.
- 优化交互式变基：提交列表倒序显示，合并/删除/移动按组操作，可编辑 squash 摘要，并在执行前检查数据大小。

- feat(git): align interactive rebase editing with GitGT (e4edfbf)

## v0.0.47 — 2026-12-16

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

- feat(editor): dim unused imports for JS, TS, Python, Rust and Java (c63fe85)
- feat(agent): look up model context window on demand (0c2a7e2)
- fix(editor): use native clipboard for context-menu paste (badb64d)
- fix(git): align graph scope and branch navigation (e19b328)
- fix(git): restore all-branch checkout interactions (9fd4eae)
- fix(git): reveal graph after branch location (42f10a9)
- fix(git): navigate selected branches with Right Arrow (6f7ec51)
- feat(git-graph): jump to the end of filtered history (5007be9)
- feat(ui): review agent turns and polish workspace controls (201dddd)
- feat(ui): unify workspace chrome, icons and folder search (e3518dc)
- fix(git-graph): connect working tree to first history row (d0f672e)
- feat(search): stack folder searches in the include box (b213e33)
- test(git-graph): use getAttribute for edge path assertions (54bfec8)

## v0.0.46 — 2026-12-15

- Preserve the cached transcript when an earlier chat page is unavailable during fork or hand-off.
- Fork 或移交时，如果更早的对话页不可用，仍保留当前已缓存的对话内容。
- Keep Git Graph scope and ref filters during visible branch/tag jumps, relaxing only filters that hide the target.
- Git Graph 分支/tag 跳转会保留当前筛选；只有目标被筛掉时才逐步放宽对应条件。
- Align Git Graph selection anchors, pending jumps and filtered tip fallback with GitGT across both date orders.
- 从 diff 打开工作区文件时定位当前可见代码行，不再固定跳回首处改动。

- fix(git): preserve graph navigation across history changes (e16ee2a)
- fix(git): align graph navigation with GitGT (26a2716)
- fix(diff): open worktree file at visible diff line (d3934ab)
- feat(agent): add reply, fork and hand-off actions to replies (04b81e3)
- fix(git): preserve graph filters during ref jumps (5f3c94e)
- fix(agent): tolerate unavailable history pages when branching (fd047b3)

## v0.0.45 — 2026-12-15

- Hide the reserved HEAD lane until a real branch path reaches it, removing the extra leading segment when newer branch tips converge on HEAD.
- 修复 Agent 选项卡片的自定义回答输入框在中文输入法选字时按 Enter 误提交的问题；组合确认 Enter 不再发送，下一次独立 Enter 才提交。
- 历史会话操作菜单新增 Fork：可直接从已保存会话创建原生会话分支并打开，无需先恢复原会话。
- 历史会话标题栏新增更多操作：二次确认后可删除当前项目的全部会话并清空记录。
- Git 源代码管理文件较多时改用随滚动淡入的覆盖式滚动条，不再占用列表宽度，滚动条隐藏或出现时界面宽度保持稳定。
- macOS 支持将文件夹拖到 Dock 中的 Tide 图标直接打开对应项目：冷启动只在单一窗口打开该文件夹（不再同时恢复上次项目），已打开的项目会聚焦现有窗口。
- 修复发布前测试：Agent 历史页测试 mock 补齐 `interjecting` 状态；Git 图跟踪徽标断言改为新的实心底色（bg-success / bg-warning）。

- fix(git): hide baseline lane until branch convergence (e879a98)
- fix(git): soften current branch badge contrast (6b1f0e4)
- fix(git): keep branch badge solid with tracking chips (9fdfe2f)
- feat(ui): improve workspace drops, agent UX and Git scrolling (799430a)
- test: align history mock and tracking badge assertions (48819fa)

## v0.0.44 — 2026-12-14

- Git blame 浮层新增作者头像：GitHub noreply 邮箱直取 GitHub 头像，其余走 Gravatar 的 identicon，离线和加载失败回退作者首字。
- 分支搜索视图改为单击或回车直接检出并关闭；行尾悬停按钮可在 Git Graph 中定位该分支，远程分支检出前保留确认。
- Git blame 提交浮层中的作者、提交说明、路径和行内容可选中复制；鼠标移入浮层或拖选文字时保持打开，点击外部、Escape 或滚动后关闭。
- Git 提交图改用 Catppuccin 风格的 10 色分支色板，暗色和亮色主题分别取色，降低饱和度并提升多分支可读性。
- 文件树选中和悬停行的底色按面板可滚动宽度铺满，不再在右侧留出空白；横向滚动时仍然覆盖整行。
- 修复 Git 提交图测试在高负载/Windows CI 下的时序不稳定：重载期间只断言旧列表仍可见而非过渡期的双份文本；旧行被替换改为等待；行元数据用例放宽到 15 秒。

- feat(git): switch branches on row click and add graph action (821fb41)
- fix(editor): follow caret for title-bar symbol breadcrumbs (e6cc4d2)
- fix(git): keep blame card open while copying text (6d13d0a)
- feat(ui): add blame avatars, Catppuccin lanes and tree row fill (4951697)
- test: stabilize commit graph reload assertions (b96b171)

## v0.0.43 — 2026-12-13

- Fix false graph lanes at located/paged boundaries with bounded lane seeds and compact overflow lane state; discard orphaned seed lanes at the complete oldest-first boundary. Keep the disconnected working-tree marker visible before commits in oldest-first mode and connect it only on the newest-first first page when HEAD is loaded.

- fix(git): connect graph lanes without extra segments (e8399e6)
- fix(git): omit false incoming graph segment (6e28a47)
- fix(git): join working tree graph in both sort orders (8cdab0a)
- fix(git): stabilize graph lanes across sort orders (bf78bcf)

## v0.0.42 — 2026-12-12

- Restore single-click history navigation for local and remote branches and tags; keep branch checkout on double-click, and localize the native Git menu About item with the Git language.

- fix(git): restore ref navigation and menu localization (81021f1)

## v0.0.41 — 2026-12-12

- Show a localized low-storage error and remove incomplete update downloads when writes fail.

- fix(update): handle storage-full download failures (d6f1f2d)

## v0.0.40 — 2026-12-12

- 移除已下线的自定义 Git Actions 执行器、默认预设、IPC 入口和关联文案。
- 修复删除聊天时并发历史请求可能重新插入已删除会话的问题。
- 提交图右键操作按类型区分文字颜色：Cherry-pick 为绿色，Merge/Rebase 为蓝色；交互式变基中的 Edit message 为黄色。
- 精简 Git 源代码管理：提交信息只保留最近记录；统一工具栏、Git 菜单和项目菜单中的 stash、标签同步、撤销提交与重置入口；stash 弹窗支持应用上一个 stash 和二次确认清空。
- 完善 Git 提交图：Remote/Tags 支持全选、半选、本地与不显示筛选，默认显示；搜索与分支筛选宽度受限且可查看完整内容；分支和标签可定位历史，深页支持双向加载与回到起点，HEAD 更新时自动跟随。
- 按 GitGT 最新规则完善提交图绘制：提交路径颜色沿祖先延续、在真实汇合点合并并压缩空 lane，使用适配主题的彩虹七色；补充分离 HEAD 标识和分支 ahead/behind 标记。分支列表右键以 Pull 拉取本地跟踪分支，当前分支仅快进，脏工作区、分叉历史和其他工作树占用会阻止更新；Merge/Rebase 菜单使用蓝色文本。
- 修复分支搜索输入被系统自动纠正或首字母大写的问题，并避免输入法组合期间误触发分支操作。
- 远程分支改为单击确认检出，右键菜单可跳转到 Git Graph 查看提交。
- Git blame 行内提示去掉 hover 下划线与高亮色，长摘要不再显示省略号；提交浮层中的代码行改为无背景直接展示。
- 修复 Xcode Light 等浅色主题下文件树与编辑区之间透出的白色分隔带，保留原拖拽范围与细线。
- 设置 > 智能体新增最多 8000 字符的自定义提示词，并在每轮 Claude / Codex 对话中注入。
- 修复恢复历史会话后滚动条跳到上方、Agent 对话中滑块跳动的问题：聊天记录按真实高度完整布局，恢复后保持贴底直到用户主动上滑；历史会话优先加入已有聊天分栏并保留原标签。历史列表会在空闲和悬停时预加载，悬停会话行也会预热正文，打开更快。

- perf(ui): stabilize folder chains and virtualize history (bb88b55)
- feat(agent): add custom prompt and refine blame UI (16b7281)
- fix(agent): stabilize history scrolling and preload chats (5f11cf1)
- feat(git): streamline source control workflows and graph (097bdb7)
- fix(git): preserve branch input and confirm remote checkout on click (60cdd59)
- feat(git): color-code history context actions (bf61493)
- feat(git): refresh source control and website screenshots (6d07218)
- refactor(git): remove retired custom action runner (2f80354)

## v0.0.39 — 2026-12-11

- 搜索面板与结构面板改为窗口化渲染：大结果集只挂载可见行，展开/收起与键盘选择保持原有行为，节点数不再随结果数增长。
- 大文件 side-by-side diff 改为窗口化渲染：只保留可见窗口的 DOM 行与行号，滚动和首处改动定位更顺，节点数与内存不再随文件行数增长；统一 diff 与 blame 的滚动按帧合并；编辑器滚动时彩虹括号与 import 装饰复用视口缓存，悬停符号在滚动停下后再解析。
- 标题栏路径与悬停符号合并为尾部优先的自适应面包屑：空间不足时自动折叠中间层级，始终保留文件名和最内层符号；点击省略号可在文件树中定位并居中第一个被折叠的文件夹。
- Agent 历史会话改为紧凑单行列表：默认加载 50 条并按需追加，悬停或右键显示重命名、固定/取消固定与删除；固定会话置顶并持久化到会话记录，重命名同步已打开标签，列表按固定优先排序且不再随流式输出整体重渲染。
- 状态栏分支弹层搜索改为 120ms 防抖并跳过输入法合成过程，清空与精确回车立即落定；分支行按需重渲染，数千分支下输入、hover 和方向键不再卡顿。
- 修复共享弹窗背景缺失：Git 推送/分支及各确认、编辑弹窗不再透出底层内容，Push 弹窗的标签、Force push 与底部按钮恢复可读。
- 编辑器 Cmd/Ctrl 点击 import 支持 `@` 前缀项目别名及 `@scope/package` 等 npm 依赖：按 `tsconfig`/`jsconfig` 的 `paths` 和包 `package.json` 入口打开文件，依赖文件不再触发隐藏文件树的未找到提示。
- Git 提交图在筛选重载期间保留当前已加载的提交行；选择提交时先显示行内元数据，并并行读取提交正文与文件，文件就绪后立即读取 Diff。
- 编辑器和文件标签右键菜单新增“保存且不执行任何格式化”，跳过格式化工具及保存时的空白整理设置。
- 编辑器和文件标签右键菜单新增常用文件切换、保存及保存并格式化；标题栏项目图标菜单新增窗口控制、分层 Git 操作、设置、关于和二次确认的完全退出；双击状态栏内存用量打开设置的关于页。
- 文件树滚动条改为 overlay 指示器：隐藏原生滚动条与 gutter，纵向、横向共用一套显隐逻辑，仅在滚轮或分页键盘滚动时出现，停止约 700ms 后淡出；启动恢复位置、程序化 reveal 不闪现，静止时不占布局宽度。
- 侧边栏与编辑器的分界改为 Cursor 样式：一条常驻细线标记边界，整条 6px 区域可直接拖拽，悬停时细线增亮而非出现紫色粗条。Search / Git / Structure 面板的滚动条改为自绘内缩滑块：贴边常驻但右缘内缩 3px、与分界细线明显分离，悬停面板或滑块时增亮；不再使用系统原生亮色滚动条（本机 WKWebView 设置 scrollbar-width/color 会禁用 ::-webkit-scrollbar 且无视 scrollbar-color，须还原 auto 后用容器复合选择器绘制，纯 hover 显隐因伪元素仅在滚动/点击时重绘而不可靠）。
- 状态栏左下角合并「拉取当前分支」和「获取远程分支」为单个同步按钮（对齐 Cursor/VS Code）：图标为两端带实心上/下箭头的循环弧（与 Cursor 的 codicon sync 同构），点击按需拉取并推送、无差异时静默 fetch；同步期间图标原地旋转；分支与上游存在差异时显示「落后数↓ 领先数↑」（0 也拼出，如 0↓ 2↑），完全同步时不显示；存在冲突或进行中的合并时整组转为警告色。分支、同步、提交图三个图标放大至 14px 并加大间距。
- 左下角分支弹层顶层新增固定「创建分支」行：无需先输入即可打开新建分支对话框；键盘索引同步调整，输入过滤时仍保留按输入名创建的底部行。
- Material 文件图标主题扩大覆盖面（对齐 Cursor 默认主题观感）：新增约 60 个常用文件夹与 50 个现代工具配置文件的专属图标，并为 AI 工具目录补齐点文件夹图标——.agents / .claude / .cursor 用上游原生图标，.codex（青色提示符）与 .codegraph（蓝色节点图）按同款文件夹+徽标语言手绘补位；刷新精灵图后 material 集达 334 个符号；精灵图预算从 650KB 调整为 730KB。
- 新增 Dracula Soft 主题：取自官方扩展 2.25.1 的 Soft 变体，保留 Dracula 色相并降低对比；外观菜单与命令面板可直接切换。
- 编辑器右侧新增符号与搜索刻度：按 class / function 层级显示结构、查找时标出命中行，点击刻度直接跳转（只占右边缘 8px）。
- 标题栏路径新增悬停符号层：跟随鼠标显示当前函数、方法或变量的层级，点击符号直接跳转到声明。
- 设置 > 文件图标新增 6 套主题（Material、Minimal、VS Code Icons、Catppuccin、Devicon、Fluent），改为卡片选择并即时预览；保留“不显示”选项。
- 修复 Git 差异标签页「左右对比」两栏滚动不同步：未暂存差异的编辑器右栏现在会随左栏滚动，反向也一样。
- Agent 对话中的权限拒绝改为红色状态卡，Deny 操作使用危险色，并统一权限卡的标题、详情与状态层级。
- Git 提交图的推送对话框在读取分支和推送期间显示加载状态，避免误以为界面卡死。
- 未初始化 Git 的项目仍显示左侧源代码管理入口，点击可打开面板查看初始化提示。
- Agent 历史会话去掉标题下方的项目名；清空上下文执行计划时保留用户输入标题，历史卡片中的 Agent 图标改为垂直居中。
- 修复智能体对话结束时把正在向上阅读的对话拉回底部：完成只让仍在跟随的对话贴底，已暂停的阅读位置保留，并可用「跳转最新」返回末尾。
- 修复源代码管理打开 diff 时偶发未落到第一处改动、右栏编辑器首次挂载后滚动条跳动的问题。
- 修复恢复历史会话后用滚动条向上阅读时位置被拉回底部、滑块跳动的问题：空闲会话首次贴底后不再持续跟随，滚动条拖动与明显上滑会暂停跟随，暂停时延后切换尾部渲染并合并锚点读取。
- 修复发布前检查在 CI 下的三处不稳定：i18n 扫描不再把 CJK 列宽测试夹具识别为硬编码文案；大 diff 虚拟高度测试夹具改为与 hunk 行数一致；Git 提交图两处并发时序测试改为等待 UI 落定，避免高负载下误报。

- fix: windows 体验实机优化 (144bd4f)
- perf(git): debounce branch search and repaint only changed rows (e730e2a)
- feat(ui): add overlay scrollbars to the file tree (ed478ad)
- fix(agent): keep restored history scrolling stable (4f09299)
- feat(agent): compact history list with pin and rename actions (16bb974)
- feat(ui): add adaptive trailing-first title breadcrumbs (4cf279a)
- perf(ui): virtualize diff panes and sidebar lists (b412712)
- test: stabilize release preflight fixtures and timing (1ca33f7)

## v0.0.38 — 2026-12-10

- 修复共享弹窗背景缺失：Git 推送/分支及各确认、编辑弹窗不再透出底层内容，Push 弹窗的标签、Force push 与底部按钮恢复可读。
- 编辑器 Cmd/Ctrl 点击 import 支持 `@` 前缀项目别名及 `@scope/package` 等 npm 依赖：按 `tsconfig`/`jsconfig` 的 `paths` 和包 `package.json` 入口打开文件，依赖文件不再触发隐藏文件树的未找到提示。
- 编辑器和文件标签右键菜单新增“保存且不执行任何格式化”，跳过格式化工具及保存时的空白整理设置。
- 编辑器和文件标签右键菜单新增常用文件切换、保存及保存并格式化；标题栏项目图标菜单新增窗口控制、分层 Git 操作、设置、关于和二次确认的完全退出；双击状态栏内存用量打开设置的关于页。
- 侧边栏与编辑器的分界改为 Cursor 样式：一条常驻细线标记边界，整条 6px 区域可直接拖拽，悬停时细线增亮而非出现紫色粗条。侧栏滚动条改为自绘内缩滑块：贴边常驻但右缘内缩 3px、与分界细线明显分离，悬停文件区或滑块时增亮；不再使用系统原生亮色滚动条（本机 WKWebView 设置 scrollbar-width/color 会禁用 ::-webkit-scrollbar 且无视 scrollbar-color，须还原 auto 后用容器复合选择器绘制，纯 hover 显隐因伪元素仅在滚动/点击时重绘而不可靠）。
- 状态栏左下角合并「拉取当前分支」和「获取远程分支」为单个同步按钮（对齐 Cursor/VS Code）：图标为两端带实心上/下箭头的循环弧（与 Cursor 的 codicon sync 同构），点击按需拉取并推送、无差异时静默 fetch；同步期间图标原地旋转；分支与上游存在差异时显示「落后数↓ 领先数↑」（0 也拼出，如 0↓ 2↑），完全同步时不显示；存在冲突或进行中的合并时整组转为警告色。分支、同步、提交图三个图标放大至 14px 并加大间距。
- 左下角分支弹层顶层新增固定「创建分支」行：无需先输入即可打开新建分支对话框；键盘索引同步调整，输入过滤时仍保留按输入名创建的底部行。
- Material 文件图标主题扩大覆盖面（对齐 Cursor 默认主题观感）：新增约 60 个常用文件夹与 50 个现代工具配置文件的专属图标，并为 AI 工具目录补齐点文件夹图标——.agents / .claude / .cursor 用上游原生图标，.codex（青色提示符）与 .codegraph（蓝色节点图）按同款文件夹+徽标语言手绘补位；刷新精灵图后 material 集达 334 个符号；精灵图预算从 650KB 调整为 730KB。
- 新增 Dracula Soft 主题：取自官方扩展 2.25.1 的 Soft 变体，保留 Dracula 色相并降低对比；外观菜单与命令面板可直接切换。
- 编辑器右侧新增符号与搜索刻度：按 class / function 层级显示结构、查找时标出命中行，点击刻度直接跳转（只占右边缘 8px）。
- 标题栏路径新增悬停符号层：跟随鼠标显示当前函数、方法或变量的层级，点击符号直接跳转到声明。
- 设置 > 文件图标新增 6 套主题（Material、Minimal、VS Code Icons、Catppuccin、Devicon、Fluent），改为卡片选择并即时预览；保留“不显示”选项。
- 修复 Git 差异标签页「左右对比」两栏滚动不同步：未暂存差异的编辑器右栏现在会随左栏滚动，反向也一样。
- Agent 对话中的权限拒绝改为红色状态卡，Deny 操作使用危险色，并统一权限卡的标题、详情与状态层级。
- Git 提交图的推送对话框在读取分支和推送期间显示加载状态，避免误以为界面卡死。
- 未初始化 Git 的项目仍显示左侧源代码管理入口，点击可打开面板查看初始化提示。
- Agent 历史会话去掉标题下方的项目名；清空上下文执行计划时保留用户输入标题，历史卡片中的 Agent 图标改为垂直居中。
- 修复智能体对话结束时把正在向上阅读的对话拉回底部：完成只让仍在跟随的对话贴底，已暂停的阅读位置保留，并可用「跳转最新」返回末尾。
- 修复源代码管理打开 diff 时偶发未落到第一处改动、右栏编辑器首次挂载后滚动条跳动的问题。

- feat(ui): cursor-parity sidebar, sync button and icon coverage (107acd8)
- fix(git): keep opened diffs anchored when the worktree editor mounts (6f29f90)
- feat(ui): expand title-bar and file context menus (3a4e425)
- feat(editor): add save without formatting option (83d29d6)
- feat(editor): resolve alias and package import links (35ba03d)
- fix(ui): restore opaque shared dialog surfaces (99a3965)
- fix: repair release build and failing frontend tests (773ec71)

## v0.0.37 — 2026-12-09

- 新增 Dracula Soft 主题：取自官方扩展 2.25.1 的 Soft 变体，保留 Dracula 色相并降低对比；外观菜单与命令面板可直接切换。
- 编辑器右侧新增符号与搜索刻度：按 class / function 层级显示结构、查找时标出命中行，点击刻度直接跳转（只占右边缘 8px）。
- 标题栏路径新增悬停符号层：跟随鼠标显示当前函数、方法或变量的层级，点击符号直接跳转到声明。
- 设置 > 文件图标新增 6 套主题（Material、Minimal、VS Code Icons、Catppuccin、Devicon、Fluent），改为卡片选择并即时预览；保留“不显示”选项。
- 修复 Git 差异标签页「左右对比」两栏滚动不同步：未暂存差异的编辑器右栏现在会随左栏滚动，反向也一样。
- Agent 对话中的权限拒绝改为红色状态卡，Deny 操作使用危险色，并统一权限卡的标题、详情与状态层级。
- Git 提交图的推送对话框在读取分支和推送期间显示加载状态，避免误以为界面卡死。
- 未初始化 Git 的项目仍显示左侧源代码管理入口，点击可打开面板查看初始化提示。
- Agent 历史会话去掉标题下方的项目名；清空上下文执行计划时保留用户输入标题，历史卡片中的 Agent 图标改为垂直居中。
- 修复智能体对话结束时把正在向上阅读的对话拉回底部：完成只让仍在跟随的对话贴底，已暂停的阅读位置保留，并可用「跳转最新」返回末尾。

- feat(editor): add symbol rulers and title-bar symbol breadcrumbs (dbe325f)
- feat(ui): add six file icon themes with preview cards (3595587)
- fix(git): keep side-by-side diff panes scrolling in sync (9ad2953)
- fix(ui): improve permission refusal, push loading and Git entry (e6344d0)
- fix(ui): unify modal dialog buttons and layouts (0e29e73)
- refactor: remove Tasks and Problems, keep Git action runner (13943fa)
- fix(agent): preserve prompt titles and refine history cards (1999035)
- feat(theme): add the official Dracula Soft palette (ee82dc4)
- fix(agent): keep paused chat reading position after completion (14306f2)

## v0.0.36 — 2026-12-08

- 修复从分支菜单定位提交图时提示“非法的 commit id”：分支数据改用完整 SHA，提交图跳转和“检出为”操作不再收到缩写 ID。
- 文件树删除改为 Finder 同款行为：Delete / Cmd+Backspace 直接移入系统废纸篓，永久删除改为 Option+Cmd+Backspace、Shift+Delete 或右键“立即删除”并保留危险确认；废纸篓失败只报错，不会自动永久删除。
- 修复 macOS 标题栏拖拽闪烁与漂移：位移改回系统原生拖拽，窗口严格跟随鼠标，跨不同缩放比例显示器不再抖动。
- 修复欢迎页快捷入口的文案与多个快捷键碰撞：快捷键改在文案下方换行展示，窄分栏下也能完整显示。
- 行内 Git blame 默认开启：新安装直接显示当前行 blame，已有配置继续沿用保存的开关，不受影响。
- 顶部通知消息右侧新增关闭按钮：可单独关闭某条提示，其余消息保留；点击整张卡片关闭的原有行为不变。
- 统一文件定位菜单文案：macOS 使用“在 Finder 中显示”，Windows 及其他平台使用“在文件夹中显示”，并移除错误提示中写死的 Finder。
- 修复从暂存区打开文件对比时偶发不跳到第一处改动、滚动条停在异常位置的问题；重复打开同一文件也会回到第一处改动。
- 移除 Agent 对话中工具与思考行左侧的竖线边框，避免在活动卡片内出现重复边框。
- 修复编辑器滚动条“乱跳”：查找栏全部替换、项目搜索替换、格式化/保存整理空白、从磁盘重载、分屏镜像与可编辑 Diff 外部同步都按“可见行 + 行内偏移”保持视口，整篇替换保留光标行列，后台标签重载与重启恢复停在原光标行。

- fix(ui): restore native macOS title-bar dragging (7c50a90)
- fix(ui): stack welcome shortcut keys under labels (9d6469c)
- chore: streamline AI docs, toast dismissal and blame default (2eb7598)
- fix(git): anchor opened diffs and unify reveal labels (5cbdc39)
- fix(agent): remove redundant left borders from chat activity rows (c1e33bd)
- fix(editor): keep the visible line stable across edits and reloads (d730174)
- fix: move tree deletes to Trash and pass full branch SHAs (333195a)
- test: enable multi-cursor and measured fixtures in editor tests (0cb92eb)

## v0.0.35 — 2026-12-07

- 修复 macOS 标题栏拖拽跨不同缩放比例显示器时窗口跳到远处的问题：拖拽原点改为一次读取，拖拽过程中不再读取窗口物理位置或缩放比例。

- fix(ui): keep title-bar drag stable across mixed-DPI displays (b78824e)
- docs(runtime): tighten window drag notes within doc budget (0c66d64)

## v0.0.34 — 2026-12-07

- 修复 macOS 标题栏拖拽无法移动窗口的问题：手动跟随鼠标的拖拽实现补上窗口定位权限。
- 长对话不再越跑越卡：连续的思考与工具调用折叠成一行可展开的活动摘要，运行中只显示最新一条，避免每次工具切换整段展开/收起造成跳动；折叠内容不渲染，四百行的长轮次节点数从上千降到几十。回复里每条内容行只在自身变化时重绘，转写大小按记录缓存而不再在每次流事件里整体序列化，复制按钮改为点击时才拼接文本。
- Git Graph 不再随普通文件改动和自动保存整页重载：提交历史与工作区状态分开更新，后台刷新保留当前内容与滚动位置，修复频繁闪烁和跳回顶部。

- fix: stabilize window drag, agent activity and Git graph (542784c)

## v0.0.33 — 2026-12-07

- 欢迎页快捷键卡片按面板宽度排成 2/3 列，中文长文案不再把快捷键挤到下一行。
- 状态栏“拉取”换成无底线的向下箭头；欢迎页、对话、Git 图谱和空标签页不再显示“纯文本”。
- 常用文件弹窗去掉可见的“常用文件”标题，保留无障碍名称。
- macOS 窗口改为手动跟随鼠标拖拽，修复偶发的抓取点偏移；Windows/Linux 保持原行为。
- Git Graph: remote branch and tag single-clicks locate the target commit without closing the picker; double-click checks out after confirmation. Navigation keeps unrelated filters and sort order, and visibility toggles preserve the selected commit or HEAD. The detached-HEAD filter-row return button is removed; toolbar Reset returns to the saved or most recent local branch.
- Git menu excludes lock repair and original-branch recovery entries; toolbar Reset returns to a valid saved/recent branch, skips stale saved branches, aborts in-progress operations and protects untracked files.
- Git Graph More no longer duplicates the toolbar Reset action.
- 源代码管理的已改动文件行内恢复“放弃更改”按钮（红色弯箭头，位于暂存按钮之前），未跟踪文件不显示该按钮，避免把“放弃”变成删文件；破坏性操作仍走右键菜单的二次确认。
- 修复终端里 `git rebase -i`、`git commit` 等交互命令不打开编辑器的问题：启动的 shell 不再继承外部进程的 `GIT_EDITOR` / `GIT_SEQUENCE_EDITOR` 覆盖项，改为按 git 自身规则选用编辑器。
- 终端正文新增右键菜单：复制、以 HTML 格式复制、选择全部、粘贴、清除与终止终端，剪贴板改走原生接口，沙箱内也能读写；终止只结束进程，标签与屏幕内容保留并可重启。
- 第三方端点的 Claude 对话恢复前缀缓存命中：不再发送每请求都变的计费归属头，OpenAI 形态中转站（DeepSeek 等）因此能复用系统提示前缀，输入 token 按缓存价计费；官方 Anthropic 端点保持原样。
- 长对话不再越跑越卡：连续的思考与工具调用折叠成一行可展开的活动摘要，折叠内容不渲染，四百行的长轮次节点数从上千降到几十；回复里每条内容行只在自身变化时重绘，转写大小按记录缓存而不再在每次流事件里整体序列化，复制按钮改为点击时才拼接文本。
- 修复智能体对话结束时滚动条没有贴底、偶发上跳：跟随时关闭 WebKit 原生滚动锚定，完成布局跨帧收敛到尾消息，尾回复保持完整渲染；未贴底时仍可通过「跳转最新」恢复。
- 智能体长时间没有新输出时，状态行改为显示「已 N 秒没有新输出，模型可能仍在处理」，用于区分「模型在算」和「真的卡住」；等待权限确认时仍优先显示等待提示。
- 文件可以直接拖进智能体输入框作为附件：拖到输入框上时边框高亮，松手后文件挂进当前对话的上下文，文本文件会顺手读出内容一起发给模型，工作区外（如下载目录）的文件也能读，图片和超大文件仍走路径由模型自己打开；不再被当成标签页打开。文件夹拖到输入框会被拒绝并提示改拖到输入框外，不会替换工作区。
- 自定义端点的模型可以单独填上下文窗口：Codex 对不在自己目录里的模型按 258400 估算，于是界面在 87% 就报警、压缩也来得过早，而中转站实际能收更长的提示。填好后按该模型的真实窗口启动；Codex 只能通过生成一份目录文件来实现（`model_context_window` 对目录外的模型不生效），该文件放在 Tide 缓存里，不碰你的 `~/.codex`。
- 自定义端点的每个模型改为弹窗编辑：模型 ID、显示名、上下文窗口、最大输出 token 各占一行，Codex、Claude Code 都支持。Claude Code 只区分 200k 与 1M，所以填到一百万及以上会走它的 1M 预算，更小的值无法传给 CLI；最大输出 token 是 Claude Code 独有的（Codex 没有这项设置，因此不显示）。填错范围的值会被丢弃而不是截断——窗口填大了会让 CLI 跳过自己的压缩、中途报上下文错误。
- 上下文满了不再只能重开对话：压缩不再恢复那个已经超标的会话，改为按条数从本地记录重新组装摘要请求、以新会话发出，所以上下文越满越能压得掉；失败时直接在回复里提示原因并提供「压缩后继续」和「重新开始」，失败的发送不会再无声无息地重复同一个超长请求。
- 上下文用到 100% 但还没报错时也提前提示并可「压缩后继续」：之前只等发送失败才提示，而那时界面上往往还有一个待回答的问题，回答它又要发起新轮次、照样超限，于是哪边都走不通；现在这种情况可以直接压缩绕过，仍有空间时压缩依旧被拦下，避免白扔一个待决定的问题。
- 修复自定义 Codex 端点在 `codex 0.172` 上完全无法启动的问题：该版本已拒绝 `wire_api = "chat"`，而设置页仍提供这个选项，选过它的端点在发消息时会直接以退出码结束、只在 stderr 留下一句被忽略的提示。现在一律按 `responses` 启动，设置页也不再提供无法生效的选项。
- 首屏观感降噪(对标安静高级的编辑器质感):Welcome 的主操作卡与项目/收藏 chip 去掉常驻描边,只保留安静的表面色,悬浮时才浮起(轻背景 + 分层投影);移除悬浮时的 accent 描边,强调色只留给图标与「当前项目」徽章。区块标题改用小号大写字距排版(仅影响拉丁字符,中文不变)。
- 顶部 chrome 发丝线统一:标签栏底部分隔线从普通线降为细线,与标题栏、状态栏一致,整条顶部区域读作一个安静的整体;选中标签的圆角胶囊与分层投影继续承担内容区边界。
- Welcome 主标题与品牌标垂直光学对齐(`leading-none`),悬停过渡收窄为背景色与投影两项,减少属性切换噪音。

- fix(git): preserve graph navigation and reset recovery (bfa9630)
- fix(git): remove duplicate reset from graph menu (3f7a7f6)
- feat(agent): attach dropped files and tune per-model context limits (951f5db)
- feat(ui): quiet welcome surfaces and unify chrome hairlines (b961776)
- fix(ui): correct chrome drag, status labels and welcome layout (d73c3f6)
- fix(agent): keep chat scrolled to the end on completion (f42626d)

## v0.0.32 — 2026-12-04

- 编辑器外壳打磨:窗口失焦时标题栏、活动栏、标签栏与状态栏的文字按 macOS 非活跃窗口约定整体退后(纯 CSS 变量切换,表面、边框与红黄绿信号色保持不变),切回窗口立即恢复。
- 选中标签、弹层与对话框的阴影改为「接触影 + 环境影」多层组合,浮起的元素更有物体感;全部主题经 `--c-shadow` 自动继承。
- 标题栏底部分隔线降为细线,与标签栏的内容边界线分层;Welcome 主操作卡描边柔化并在悬浮时轻微浮起;token 用量面板的硬编码圆角与阴影收敛到全局 token。
- Windows 流畅度优化：窗口被遮挡或失去焦点后不再暂停渲染与计时器，切回时不再整屏补帧；窗口缩放时终端 PTY 尺寸合并发送，拖动窗口不再被 ConPTY 逐帧重排卡住；终端单帧输出上限降到 64 KiB。界面字体在 Windows 走 system-ui（Segoe UI）并以微软雅黑作为中文回退，不再落到 Arial / 宋体；macOS 仍优先使用苹果字体，行为不变。
- Agent 面板流式输出提速：不再用 24ms 打字机逐帧重解析整段 Markdown，改为按到达批次直接渲染并缓存未变化的段落；工具卡只解析首屏需要的输出，工作集计量按消息对象缓存，流式输出期间快照改为 2 秒一次（结构与收尾事件仍即时落盘）。长对话、长回答时不再越用越卡。
- 窗口拖动/缩放不再每帧重渲染整个工作区：编辑器区高度只在终端面板存在时测量。
- 文件树键盘：聚焦文件树时 ⌘/Ctrl + 上下左右按视口分页滚动且不改变选中，打开所选行从 ⌘↓ 迁到 ⌘↵（Agent 聊天内 ⌘↓ 仍跳到最新）；选中/悬停底色改为铺满整列宽度，长文件名延伸到内容宽度。
- 差异视图：新增/删除/修改行底色改用主题派生的 `--c-diff-*`，不再依赖信号色的透明度；未暂存差异的可编辑右栏也会标出新增/修改行及改动片段，从差异“打开文件”会定位到首个改动行。
- 状态栏左下角 Pull 换成无外圈的下载字形；打开右侧 Agent 分栏或收起分栏不再重建主编辑器，左侧代码滚动位置保持不变。
- 终端中文输入法回车选字不再误发送：WKWebView 在组合结束事件之后补发的确认 Enter 会被吞掉一次，下一次无组合 Enter 才提交，Claude Code 等交互式程序不再把选字当成回车。
- 终端按当前主题上报背景明暗：创建 PTY 时写入 `COLORFGBG`，浅色主题下 Claude Code 等 TUI 不再误判为深色底而渲染浅色文字；运行中切换主题也会通过 2031 主题通知让支持该协议的程序重新取色。
- 快速打开文件不再在成功跳转后误报“找不到文件”：去掉重复的文件树定位请求，目标文件会在文件树中垂直居中；较长的提示文本也会在通知卡片内换行，不再撑破边框。
- 差异与 Git 预览：横向滚动长行时行号固定在左侧，不再随代码移出视口；纵向滚动仍与对应行对齐。

- feat(ui): polish window chrome focus, elevation and welcome cards (31b5107)
- perf(windows): cut streaming, resize and terminal jank (5abb5c4)
- feat(ui): refine explorer keys, diff tints and split layout (0b0fd18)
- fix(terminal): report theme side and guard IME enter (3a8a316)
- fix(ui): pin diff line numbers and stabilize quick open reveals (c358f4e)
- fix(test): align agent chat scroll with batched Markdown render (5254c72)

## v0.0.31 — 2026-12-03

- 源代码管理的已改动文件行内恢复“放弃更改”按钮（红色弯箭头，位于暂存按钮之前），未跟踪文件不显示该按钮，避免把“放弃”变成删文件；破坏性操作仍走右键菜单的二次确认。
- 修复终端里 `git rebase -i`、`git commit` 等交互命令不打开编辑器的问题：启动的 shell 不再继承外部进程的 `GIT_EDITOR` / `GIT_SEQUENCE_EDITOR` 覆盖项，改为按 git 自身规则选用编辑器。
- 终端正文新增右键菜单：复制、以 HTML 格式复制、选择全部、粘贴、清除与终止终端，剪贴板改走原生接口，沙箱内也能读写；终止只结束进程，标签与屏幕内容保留并可重启。
- Git graph reference badges distinguish remote HEAD, show outlined overflow counts, follow HEAD/local/remote/tag priority, and retain readable ahead/behind counts on the selected branch. File rows open in the editor on double-click and provide reveal/path-copy actions; missing files cannot be opened or revealed.
- Simplified Git settings and menu access by removing raw config and `.gitignore` editor shortcuts plus diagnostic repair and branch-tip recovery menu items. Common commit-message input now uses the primary text color.
- Git graph reference rows now collapse tags first and lower-priority remote branches next when badge width is constrained, keeping local branches visible where possible. Branch and tag `+N` counters are separate; hovering either lists only that group's hidden refs. Added controls to locate the current branch and return to the top of history.

- feat(terminal): add shell context menu and inline discard button (ec82461)
- feat(git): refine graph and repository workflows (98eddd9)
- fix(git): align file panel tests and prepare v0.0.31 (ba09b17)

## v0.0.30 — 2026-12-03

- Fix real-time Git status/graph synchronization (relative watcher filtering, submodule/worktree tracking, persistent polling, race guards, diffEpoch updates), prevent macOS WKWebView terminal dropped keystrokes and focus loss, fix editor rename/replace/split-pane/search bugs, and polish shell, menu, dialog, and status-bar interactions.

- Show public GitHub stars in the website header and scroll light/dark demo rows in opposite directions, pausing hidden or inactive animation work.

- Add the independent Tide product website with real light/dark demo screenshots, feature introductions, published release notes, mobile-safe platform selection, and Vercel deployment configuration; refresh both READMEs.

- Complete Git UI regression coverage and prevent late checkout refreshes from clearing a newer Git operation's busy state.

- Keep Git panels, branches and the graph in sync after terminal/agent changes, recover open files on focus, and protect dirty buffers from being overwritten by external edits.
- Simplify stash preview actions, refresh the status-bar branch after checkout and support squashing selected commits into the first selected commit.
- Isolate development and debug app identity and data from installed Tide.
- Add a GitGT full-client link to Git Graph More and an About tab in Git settings.
- Restore the status-bar Pull action and route macOS Finder “Open with Tide” file URLs through the queued file-open flow.
- Consolidate project skills around canonical `.ai/skills` procedures, enforce thin agent wrappers, clarify verify/release boundaries, and add a skills index.
- Retry update failures from a fresh release check so a newer package is downloaded instead of the previously failed one.
- Add a General setting to hide the favorite-files status-bar entry; the command, list and Welcome section remain available.
- Move the `settings.json` display from About into the configuration import/export card.
- Show the Source Control commit identity as user icon plus name beside the remote eye, without the email.
- Centre Quick Open file selections in Explorer with the same reveal behaviour as double-clicking a file tab.

- ci: let packageManager pin pnpm for workflows (012fca8)

## v0.0.29 — 2026-12-03

- fix(files): handle Finder opens and restore status bar pull (9e24faa)
- feat(git): link GitGT full client from Git tools (463eae9)
- fix(dev): isolate development app identity (5bfdf1a)
- fix(git): refine stash, branch and rebase behavior (4a17608)
- feat(site): showcase Tide with real demo screenshots (1b52e0b)
- fix(editor): sync git status, stabilize terminal input and polish UI (14acb2a)
- feat(site): show GitHub stars and scroll demo screenshots (0f6d359)
- docs(skills): consolidate canonical skill boundaries (65a89cb)
- feat(ui): refine update retry, settings, identity and quick open (dc6a9d1)
- feat(git): sync views and protect dirty buffers from external edits (1461f90)
- fix(git): reset branch busy once and align merged test contracts (6d5422b)
- fix(git): finish rebasing terminal, status and agent sync (8a22782)

## v0.0.28 — 2026-12-03

- fix(settings): round fractional numeric settings (11adaff)

## v0.0.27 — 2026-12-03

- 常用文件列表在文件名下方显示完整绝对路径；右键菜单可在文件管理器中定位收藏文件，并由后端校验收藏记录和规范化路径。
- 编辑器右键菜单补齐复制、剪切、粘贴、路径复制和在文件夹中显示；右键点击选区外会将光标移到点击位置，剪切与粘贴通过编辑器状态更新，保留未保存状态和撤销历史。
- 修复从系统“打开方式”和拖拽打开单个文件时误开父目录或显示空白；Tide 注册为常见文本/源码文件的备用编辑器，不接管默认打开程序。
- 粘贴的图片改存到 Tide 自己的缓存目录（按项目分目录），不再写进用户项目、也不再改写 `.git/info/exclude`；启动时与每次写入后清理 7 天前的旧附件，只删除 Tide 自己生成的文件名，项目目录清空后一并移除。
- 智能体浏览器窗口补齐入口：回复里的 http 链接直接在浏览器窗口打开而不是替换编辑器，问句卡片里引用的链接也提供“在浏览器窗口中打开”按钮，方便扫码登录后读回对话。
- 新增智能体浏览器窗口：在独立窗口打开网页并保留自己的登录态，可把当前页面读入对话成为文本附件；正文位于跨域 iframe 时通过逐帧注入采集，读不到时只给出可读帧的文本。默认关闭，需在设置中开启。

- feat(agent): read login-gated pages in a dedicated browser window (992213e)
- fix(files): open individual files without switching workspaces (ad68316)
- fix(editor): restore editor context actions (3364153)
- feat(favorites): show paths and reveal files (991d39c)
- chore(git): ignore impeccable workspace artifacts (8ba770d)

## v0.0.26 — 2026-12-02

- 修复 Agent 输入框的 Enter 发送、命令候选选择与光标丢失：键位改由 CodeMirror 高优先级处理器执行，避免父级捕获阶段截断输入状态同步。
- Agent 输入框改用文件编辑器同款强调色 2px 光标，并在点击发送、停止后把焦点交还输入框，避免光标细到看不见或点击底部按钮后消失。
- 移除状态栏的拉取当前分支按钮；Fetch、Git 面板、Git Graph 与命令面板中的 Git 操作保持不变。

- fix(agent): route composer keys before CodeMirror bindings (c1cecbb)
- fix(agent): keep composer keys and caret reliable (18f80ef)

## v0.0.25 — 2026-12-02

- 发版技能更名为 tide-release，同步更新技能目录、包装入口与文档链接，并修复 `.ai` 文档中指向技能文件的失效相对链接。
- 新增发版技能：仅允许 main 分支，依次执行打包前检查与完整校验、自动修复、单次提交、按最新 tag 递增补丁版本，并原子推送 main 与新 tag。
- 移除源代码管理侧栏标题右侧重复的提交图图标，保留活动栏、状态栏、Git 菜单和 blame 入口。
- 统一新安装的默认字号：编辑器 14px、界面 13px、终端 13px；已有设置保留用户保存的字号。
- 修复关闭后台轮询时 Agent 回合结束、终端 Git 命令和文件保存后源代码管理及分支差异不更新的问题；状态栏 Pull 按钮先获取远程状态，仅在落后时拉取，不自动推送。
- Git Actions 将 Async Tags 固定显示在最后；提交图默认查看所有提交、时间倒序并显示远端分支与标签，筛选偏好写入全局设置且用户调整后优先；文本输入框恢复系统右键编辑菜单。
- 主页新增常用文件区，默认空列表、支持手动添加；最多展示 8 个，完整列表可搜索，并支持快捷键、打开、移除、删除确认与路径复制。状态栏最左侧增加常用文件入口；Git 分支旁增加 Pull 按钮，拉取当前分支并沿用 Git 配置。
- 完善中英文 README 功能清单，统一保留官网正在使用的工作区截图，并移除虚构的 Git 历史与设置示意图。
- Agent 模型、推理等级和权限选择器复用共享 Picker，删除重复的菜单实现。
- 统一 Git 设置语言下拉样式，并为提交图搜索框增加多语言的一键清空按钮。
- 编辑器右键菜单新增“跳至引用”，可列出该符号在项目中的所有引用位置并直接跳转。
- 未暂存改动的对比视图支持直接编辑，保留语法高亮与左右滚动同步，并标记未保存状态。
- 关闭存在未保存改动的标签页时，提供“保存 / 不保存 / 取消”三种选择，避免内容丢失。
- 活动栏图标与数字角标尺寸调整，提升可读性。
- Agent 输入框把多行或较长的粘贴内容收为光标处的行内文本块，支持多次粘贴、整块删除，并修复仅粘贴文本时无法发送、发送后内容空白的问题。
- 文件树标题栏默认保留新建文件、新建文件夹和打开项目目录，将刷新与展开/折叠收进更多菜单。
- 终端命令结束且输出安静后同步 Git 状态，并补齐状态刷新合并，及时更新分支与差异数量。
- 恢复提交图 Git Actions 按钮与跨平台默认脚本、自定义命令编辑；执行只需一次二次确认，后台静默运行，失败时显示可复制的错误详情。
- 提交图的 cherry-pick 和分支检出在操作弹窗确认后直接执行，取消重复确认；提交图打开或激活时收起编辑器分栏，禁止对其分栏或拖入编辑器分栏。
- 新增自定义模型供应商：可保存多个接口（名称、驱动 CLI、Base URL、API Key、模型列表），在对话里按接口选择使用，支持第三方或中转模型；API Key 保存在系统钥匙串，既不写入 `settings.json` 也不随配置导出，Codex 通过命令行覆盖注入、不修改用户的 `~/.codex/config.toml`。
- 自定义供应商支持连接测试：可整体测试，也可逐个模型单独测试，直接区分地址、密钥或模型问题。测试与真实发消息共用同一条 Base URL 规则，修正了 Claude Code 会重复拼接 `/v1` 导致 404 的问题。
- 自定义模型支持单独停用与就地编辑（模型 ID、显示名称、推理等级），停用的模型保留配置但不出现在选择器里。
- 供应商的 API Key 输入框支持显示/隐藏，切换供应商时自动恢复隐藏。
- 搜索结果改为紧凑列表：文件名优先并保留宽度，目录后缀紧随其后按需省略，悬停显示完整路径；匹配行去掉行号列与多余缩进，行号移入悬停提示（如“第 113 行 · 内容”），数量徽标改为低调圆角标记，快速打开列表同步统一。
- Agent 计划模式下，底部输入框可直接输入反馈并回车；自动选择“继续规划”，把反馈作为只读规划轮次继续执行，失败时恢复计划卡片和草稿。
- 状态栏主题信息后显示应用进程内存占用，前台每 30 秒更新、后台暂停，并在回到前台时立即采样；数值采用轻量双脉冲提示。
- 修复 Go Live 关闭状态在应用更新后恢复默认的问题：安装前会等待设置写入链完成，写入失败则中止更新。
- CI 仅在推送 `v*` tag（或手动 `workflow_dispatch`）时运行：main 单个 commit 与 PR 不再自动触发；tag 时由 ci.yml 跑 `pnpm check`、前端测试与三平台 `cargo test`。

- feat(runtime): show app memory in status bar (5588846)
- feat(ui): add favorites and refine status bar (0f09345)
- style(status-bar): compact memory indicator (120da83)
- perf(status-bar): pause memory sampling in background (7cb6e9e)
- feat(git): persist graph defaults and restore input menus (fad9b8e)
- fix(settings): set readable default font sizes (9826690)
- feat(agent): render pasted text as inline blocks (e4dd595)
- fix(git): refresh status locally and pull from the status bar (08eaaf3)
- feat(release): add release skill and drop duplicate graph icon (75582e4)
- refactor(release): rename release skill to tide-release (d56e43e)

## v0.0.24 — 2026-12-01

- 完善中英文 README 功能清单，统一保留官网正在使用的工作区截图，并移除虚构的 Git 历史与设置示意图。
- Agent 模型、推理等级和权限选择器复用共享 Picker，删除重复的菜单实现。
- 统一 Git 设置语言下拉样式，并为提交图搜索框增加多语言的一键清空按钮。
- 编辑器右键菜单新增“跳至引用”，可列出该符号在项目中的所有引用位置并直接跳转。
- 未暂存改动的对比视图支持直接编辑，保留语法高亮与左右滚动同步，并标记未保存状态。
- 关闭存在未保存改动的标签页时，提供“保存 / 不保存 / 取消”三种选择，避免内容丢失。
- 活动栏图标与数字角标尺寸调整，提升可读性。
- Agent 输入框把多行或较长的粘贴内容收为可移除的文本附件，支持多次粘贴，并在发送或排队时携带原文。
- 文件树标题栏默认保留新建文件、新建文件夹和打开项目目录，将刷新与展开/折叠收进更多菜单。
- 终端命令结束且输出安静后同步 Git 状态，并补齐状态刷新合并，及时更新分支与差异数量。
- 恢复提交图 Git Actions 按钮与跨平台默认脚本、自定义命令编辑；执行只需一次二次确认，后台静默运行，失败时显示可复制的错误详情。
- 提交图的 cherry-pick 和分支检出在操作弹窗确认后直接执行，取消重复确认；提交图打开或激活时收起编辑器分栏，禁止对其分栏或拖入编辑器分栏。
- 新增自定义模型供应商：可保存多个接口（名称、驱动 CLI、Base URL、API Key、模型列表），在对话里按接口选择使用，支持第三方或中转模型；API Key 保存在系统钥匙串，既不写入 `settings.json` 也不随配置导出，Codex 通过命令行覆盖注入、不修改用户的 `~/.codex/config.toml`。
- 自定义供应商支持连接测试：可整体测试，也可逐个模型单独测试，直接区分地址、密钥或模型问题。测试与真实发消息共用同一条 Base URL 规则，修正了 Claude Code 会重复拼接 `/v1` 导致 404 的问题。
- 自定义模型支持单独停用与就地编辑（模型 ID、显示名称、推理等级），停用的模型保留配置但不出现在选择器里。
- 供应商的 API Key 输入框支持显示/隐藏，切换供应商时自动恢复隐藏。
- 搜索结果改为紧凑列表：文件名优先并保留宽度，目录后缀紧随其后按需省略，悬停显示完整路径；匹配行去掉行号列与多余缩进，行号移入悬停提示（如“第 113 行 · 内容”），数量徽标改为低调圆角标记，快速打开列表同步统一。
- Agent 计划模式下，底部输入框可直接输入反馈并回车；自动选择“继续规划”，把反馈作为只读规划轮次继续执行，失败时恢复计划卡片和草稿。
- 修复 Go Live 关闭状态在应用更新后恢复默认的问题：安装前会等待设置写入链完成，写入失败则中止更新。
- CI 仅在推送 `v*` tag（或手动 `workflow_dispatch`）时运行：main 单个 commit 与 PR 不再自动触发；tag 时由 ci.yml 跑 `pnpm check`、前端测试与三平台 `cargo test`。

- feat(git): restore quiet custom actions (d5adabc)
- fix(ci): run checks on release tags, not main pushes (1869273)

## v0.0.23 — 2026-12-01

- refactor(agent): reuse shared picker and align product docs (9078e4e)
- fix(git): align settings picker and clear graph search (bf2b0b8)
- feat(editor): 跳至引用、对比视图内联编辑与界面细节打磨 (c90ebf0)
- fix(git): 恢复设置输入框样式引用并修正语言选择测试 (753a0c9)
- feat(ui): streamline agent paste, explorer actions and Git sync (fc018d9)
- refactor(git): remove custom actions and isolate graph tab (93d76ae)
- feat(agent): add custom model providers (304b91d)
- fix(agent): let a new custom model row stay visible until filled (22b6168)
- feat(agent): let the provider key be revealed while typing (61586da)
- feat(agent): test provider connections and toggle single models (524bc90)
- fix(agent): put the connection test after the model list (a3190bc)
- feat(agent): test a single model from its own row (050fffa)
- fix(agent): end the model row with the toggle (eded7fd)
- refactor(agent): share one base-URL rule between sending and testing (338e136)
- docs: fold the provider notes into one changelog entry (97f15d1)
- style(search): 收敛搜索结果列表并统一文件行路径展示 (bc8b15d)
- fix(search): 行号列按最长行号自适应，结果行不再可被选中 (aa196e0)
- style(search): 匹配行去掉行号列，行号改到悬停提示 (ee25e85)
- feat(agent): continue plans from the composer (605638a)

## v0.0.22 — 2026-12-01

- 修复 Windows 打包与 `cargo test` 编译失败：Windows 多行任务脚本改用内置 UUID 生成，不再引用未声明的 `uuid` crate。
- 修复推送对话框在远程解析完成后清空选择：切换推送远程时保留已勾选分支及自定义目标与跟踪，仅未修改的行按新远程重算。
- 维护：CI 在 main 推送时运行，Rust 测试覆盖 Ubuntu、Windows 与 macOS，并清理 Windows 构建的未使用导入与变量警告。
- 完善中英文 README，补充产品功能、系统要求、安装说明和开发指引，并加入使用虚构数据的工作区、Git 历史和 Git 设置界面示意图。
- 源代码管理收敛暂存区布局：分组复选框统一批量暂存或取消暂存，文件行保留一个主动作和更多菜单，复选框不再重复显示路径提示；跳过提交检查的状态改由提交按钮直接显示，并补全同步操作提示。
- Git 暂存与更改标题统一字重、淡底色和数量徽标：已暂存使用主题强调色，更改使用正文色，两组间增加上下各 2px 留白的分割线；跳过提交检查的菜单文字改为红色。
- 所有项目统一 Git 偏好默认值：合并后立即提交、合并提交包含被合并的提交信息、拉取时变基和后台获取远程更新默认开启，其余三个项目偏好默认关闭；前后端共用同一份默认配置，保留用户保存的 Git 全局与项目设置，移除 SourceTree 数据和配置读取，并将独立性及默认值稳定规则写入开发规范。
- 活动栏底部移除版本号；源代码管理标题改为常规左对齐，并将“打开远程仓库”按钮移到右侧设置按钮左侧。
- 新增「跟随系统 / 日间 / 夜间」外观模式：默认跟随系统，白天使用 Tide、夜间使用 Dark Modern。
- 外观设置拆成日间与夜间两个配色槽位，可在浅色与深色主题中分别自定义；点击配色同时固定到对应一侧。
- 状态栏新增日/夜切换按钮，主题菜单与设置页共用同一套模式与槽位；修复跟随系统时菜单勾选错位。
- 新增外观菜单命令与日/夜切换快捷键，`切换主题` 改为在跟随系统、日间、夜间之间循环。
- 主题配置升级到 schema 21：旧的单一主题设置按明暗自动迁移到对应槽位，跟随系统保持跟随。
- 修复 Tailwind `dark:` 变体依赖 `data-theme='dark'` 而实际永不生效的问题，改由颜色方案标记驱动。
- 终端面板标题栏新增「隐藏面板」按钮，只收起面板、不结束进程，重新打开保留原终端与输出。
- 修复终端粘贴或输入中文时显示成 `<00e4><00b8><00ad>` 之类乱码：为 PTY 补充 UTF-8 locale（macOS 优先读取系统语言），此前 zsh 在 C locale 下逐字节回显多字节字符。
- 新增 Git 提交图编辑器标签页及源代码管理、状态栏入口：支持提交说明/SHA/标签/提交人搜索、所有/当前/指定本地分支（远端复选框控制历史范围）、时间排序及远端筛选；提交、文件、差异和 blame 按需分页与虚拟展示，窗口隐藏及关闭视图会取消读取并释放数据。
- Git 历史支持确认检出提交、返回分支、标签、三种重置、撤销和 cherry-pick；交互式变基支持线性段内调整顺序、修改说明、合并、丢弃和暂停修改，并保留合并结构、继续/中止与原分支恢复。
- 增加独立 Git 软件菜单、冲突处理和锁文件诊断修复；锁清理需二次确认并重新校验，保护正在使用或近期创建的锁。Git 主动操作错误以可复制弹窗展示，后台获取保持安静。
- 差异视图支持 Ctrl/Command 增减选中行及 Shift 范围选择，执行行级暂存、取消暂存和确认放弃；支持左右/统一/blame 视图，混合暂存与未暂存更改分别校验。贮藏支持保留已暂存更改。
- Git 设置固定弹窗尺寸并统一项目控件样式，独立管理项目偏好、全局配置、提交身份、HTTP 凭据、远程和 SSH；新增命令别名、凭据助手、大小写/长路径/HTTPS/NTFS 兼容项及 URL 前缀替换，涉及安全后果的选项修改前确认。
- 整理字体设置为独立字体行、编辑器字体和界面字体两区，统一字号、粗细、斜体与预览顺序；字体连字放入编辑器区并仅影响编辑器文本。差异视图下拉移至第二行左侧，Git 输入框/下拉/复选框及两处刷新图标保持统一。
- 提交图筛选简化为所有分支、当前分支与具体本地分支，远端复选框控制是否纳入远端历史；下拉选中项加强主题色对比。凭据助手配置收拢到认证账号，区分已保存、未保存与无法读取状态，支持本次密码输入显隐、替换、连接测试及独立账号记录（仅 URL/用户名）。文件行复选框较分组复选框缩进 4px。
- 修复变基修改提交信息丢失正文及签名尾注的问题：按需读取完整消息并使用多行编辑器，编辑按提交 SHA 应用；合并提交保留 Git 生成的组合消息。统一消息与计划容量限制。
- 修复提交图分页元信息残留已淘汰提交及大量引用下遗漏当前页标签的问题；装饰引用按页流式筛选，并在全部保留页间共享数量与字节上限，引用菜单仅保存目标 SHA，长分支标签留出提交说明空间。认证页明确显示未保存的新凭据，切换用户名不再沿用其他账号的已保存状态。
- 提交图新增“显示标签”复选框和可拖动表头列宽（双击恢复默认）；标签显隐保留标签搜索能力。引用展示及缓存保留优先级统一为本地分支、远端分支、标签，窄列优先保证首个分支名称，列宽及标签显隐随当前窗口的项目视图保留。
- 提交图文件列表与提交详情之间增加可拖动横向分隔线，支持上下区域独立分配高度、键盘调整和双击恢复；提交图整体分区与左侧详情宽度一并保留当前窗口项目视图比例。
- SSH 设置改为选择密钥文件及可选 SSH 配置文件路径，仅写入 Git 全局 core.sshCommand，正确引用空格、引号和 Windows 路径；只校验文件元信息，不读取私钥，保留其他配置并检测保存前的配置变化。
- 修复带说明的认证账号下拉选中背景只铺半宽、说明对比不足的问题；修复差异与 blame 快速滚动时读取已失效 React 事件导致“编辑器出现异常”的崩溃，增加连续滚动回归。
- 提交图和文件差异共用的逐行归属信息列统一收窄为 160px，作者超长省略，悬停显示完整姓名、邮箱、SHA 和提交说明；未提交行使用本地化状态文本。
- 认证与 SSH 统一为全局设置：从 Git 全局及系统凭据助手、标准 store 文件和已知主机补充账号发现，不读取 SourceTree 数据；可登记已有凭据而不覆盖秘密，无法枚举的助手提供主机查询入口。新增递归子模块及提交/推送前检查配置。
- 提交图补回 Merge、Branch 右键操作，新增仅复制完整提交消息与提交 ID；双击优先切换该提交对应的本地分支，没有分支时确认进入 detached HEAD。
- 修正未提交节点与 HEAD 轨道坐标，移除新分支起点及根提交末端的多余线段；文件区支持名称排序列表与可折叠目录树，保持分页及虚拟渲染。日期显示今天/昨天与时间，悬停展示完整时间；详情加载邮箱匹配的 Gravatar，并突出前 8 位短 SHA。
- 提交图工具栏左侧以图标加文字展示 Pull、Push、Fetch、Branch、Reset、Refresh，右侧紧凑展示提交侧栏、Stash 和更多；筛选输入框固定宽度，更多收纳远端仓库及 Git 设置，并支持打开实际 Git 文件夹与系统 Git 终端，以及确认重置、中止操作并返回操作前分支，保留未跟踪文件并拒绝状态漂移和路径冲突。
- 未提交行的文件预览改为 HEAD 与工作区对比，包含仅暂存及混合修改；未产生提交的新增文件仍展示完整内容。
- Git 图六个主操作固定显示英文名称；修复筛选输入框继承满宽样式挤出其他控件，侧栏入口改用侧栏图标及明确提示。
- Push 新增远端选择、多分支目标映射、跟踪设置、标签推送及带 lease 保护的强推；Branch 增加新建/批量删除页签，支持本地和远端分支及强制删除。分支列表虚拟展示，操作验证快照，推送采用原子更新，删除失败保留未完成选择。工具栏留白收紧，筛选行输入居左，其余控件居右。

- Git 提交图工具栏增加 Commit、Stash、Tag、Actions；自定义操作支持全局保存名称与多行指令、执行确认、输出复制和停止。
- 标签支持添加/删除、选取提交、可选推送；本地标签列表提供复制名称、检出、推送和删除。推送失败保留已经创建的本地标签。
- 贮藏列表支持查看文件清单与差异，右键应用或删除；应用保留贮藏，弹出成功后才删除。
- 分支与提交右键新增“检出为”，可输入新分支名称；分支列表支持复制名称。Cherry-pick 支持立即提交和包含来源提交 ID。
- Git 设置增加全局差异预览上限，默认 200KB / 2000 行，轻量模式减半；超限预览在解析前跳过，避免大差异占用内存。
- Git 扩展仅对当前有效工作仓库显示，兼容 linked worktree；普通目录隐藏入口和原生 Git 菜单，不回退到其他项目。
- 修复模态弹窗内下拉列表点击外部无法关闭；读取 macOS Git 内置 osxkeychain 凭据助手，补全 GitHub 全局认证账号，旧密码不回填。
- 提交图表头显示 Commit Id；右键分别复制完整 SHA 和八位短 Commit Id。侧栏开关仅以勾选表示状态，入口图标、临时身份与字体设置细节统一。

- Commit 按钮切换源代码管理侧栏的打开/关闭；工具栏按 Commit、网络操作、分支操作分成三组并加大组间距。默认 Actions 自动选择 Windows/macOS/Linux 脚本，已有保存的用户编辑不被默认值覆盖。
- Git 设置增加独立界面语言，默认英文，支持简体中文、俄语和法语；移除 Git 项目配置项旁重复的英文括注。打开源代码管理默认切换到 Git 提交图，点击项目恢复最近打开的普通文件标签并跳过 Git blame 对比。
- 源代码管理、结构及任务面板改为选中时才加载；Git 后台获取与全局菜单控制器继续按独立配置运行。智能体聊天与历史面板按需加载，非当前聊天卸载界面组件，后台事件、会话和运行状态仍由全局 store 管理。

- fix(build): unblock Windows packaging and keep push drafts (cb1985b)

## v0.0.21 — 2026-12-01

- feat(git): simplify staging controls and skip-check state (33f1a17)
- fix(git): unify project defaults and clarify staging groups (1b1d8ef)
- feat(ui): streamline activity bar and Git header (fce7fef)
- feat: add system day/night appearance and terminal fixes (274735b)
- fix: repair appearance plumbing after the theme split (8395633)
- feat(git): add graph and repository tooling (6af9f2a)
- docs: keep upstream history linear (0bf3d99)
- docs: clarify active project principles (37f587b)
- docs: refresh bilingual product README (fad2ac3)
- perf(ui): lazy-load panels and release inactive chats (6f79010)
- chore(release): prepare v0.0.21 (c3b8717)

## v0.0.20 — 2026-11-27

- 首页合并“最近打开”标题与当前项目状态，当前项目在标题行右侧突出显示；最近项目最多 12 个，宽屏每行最多 4 个，窄屏自适应 2 或 3 列，保留路径提示与右键操作。
- 代码字体新增本机 Consolas 和内置得意黑，保留内置 Fira Code；提供本地字体缺失时的回退说明和多语言字体预览。
- 文件夹右键菜单将“在此处打开终端”移到“询问智能体”后面，保持目录定位与启动逻辑。
- 维护：项目版本配置同步到当前最新发布版本；补充字体来源与分发许可、字体资源完整性校验，以及首页布局和菜单顺序的开发规范。
- 代码字体与界面字体分别支持 100–900 字重和斜体调整，提供即时预览、配置留存及跨窗口同步；默认保持常规字重、不额外倾斜。
- 编辑器新增彩虹括号开关，默认开启；按语法嵌套层级着色并避开字符串和注释，常规文件仅处理可见区域，大文件保留轻量模式。
- 快速打开文件同时支持 Ctrl/Cmd+G 和原有 Ctrl/Cmd+P，行号跳转继续通过同一个弹窗的 `:行号` 输入完成。
- 行内 Git 提交信息延迟 1 秒显示，快速切行时取消等待和预取；编辑后的提交信息查询同样等待空闲，避免过时信息与无用查询。
- 终端字体新增独立的粗细与斜体设置，默认常规字重、不倾斜；即时预览、配置兼容与跨窗口同步，修改字体不会重建终端会话；内置斜体字形保留等宽布局与许可。
- 源代码管理在 Pull / Push 后新增“拉取所有远端信息”按钮；新增和删除文件突出显示，支持 Shift 范围多选、Ctrl/Cmd 增选，以及单个或批量暂存、取消暂存、丢弃、忽略与删除。
- 提交按钮新增“合并到上一次提交”和“跳过提交钩子”下拉选项；显示当前提交身份，支持仅当前窗口有效的临时姓名与邮箱。
- 分支新增创建、检出、获取更新、重命名、删除、强制删除、合并与变基；删除可选择同步删除远程分支，当前分支禁止删除。强制推送使用远程提交保护，避免覆盖未获取的更新。
- 源代码管理标题新增 Git 设置入口，读取当前项目有效的合并、拉取、状态刷新、后台 fetch 与子模块偏好，参考现有 SourceTree 设置兜底并按项目保存；全局配置单独分区，支持全局/项目身份、远程仓库管理和配置文件编辑。
- Stash 改为输入说明后执行；弹出 stash 从最新优先的列表选择，成功后移除所选条目、冲突时保留；新增红色“清空所有 stash”并确认。丢弃所有改动改为红色垃圾桶图标，执行前确认。
- 项目根目录标识与项目标题支持双击打开文件夹和右键快捷操作；根目录工具栏倒数第二位新增 Finder / Windows 资源管理器打开按钮。
- 欢迎页命令面板改为单列；Git blame 悬浮卡只显示当前行新增内容；Agent 文件改动列表增加行间距并隐藏零计数；Go Live 默认开启并可在设置中关闭；停止按钮补充 Esc 提示。
- 修复文件树底部展开目录时列表被拽到新底部的问题；Git 冲突操作栏改由编辑器 StateField 提供，避免编辑器异常。
- 编辑器为受支持语言增加文档符号、导入绑定与对象成员补全；跨文件成员按预算懒加载，并随内存回收释放缓存。
- 修复彩虹括号被内部语法着色覆盖的问题，保留不匹配括号的错误提示与开关后的撤销历史。
- 提交身份按项目有效 Git 配置展示，另列全局身份；使用用户图标，身份内容居左、下拉箭头居右，临时身份仅当前窗口有效且不会修改 Git 配置。
- 提交输入框新增历史记录和清空按钮；常用提交说明全局最多 10 条，可新增、编辑、删除与搜索，项目近期说明最多 5 条并去重，已使用常用说明优先排列；弹窗缩窄、长文省略并支持完整悬停提示，修复闪烁与无法选择。
- 文件复选框改为暂存开关：更改区勾选即暂存，暂存区取消勾选即取消暂存，分组复选框操作整个分组；Shift/Ctrl/Cmd 多选只高亮，多个文件时禁用复制路径和文件名。
- 分支名称悬停显示完整内容，点击打开本地分支下拉；远程仓库入口移至源代码管理标题前的小眼睛按钮，并与下方图标左侧对齐。
- Git 设置复用设置页控件，非英文界面为配置添加小字英文名称；写入只影响更改过的项目偏好，保留其他 Git 配置。
- 开发规范补充节省内存、可配置选项、UI 文案检查和提交/发版前补齐更新日志；增加暂存开关、提交历史、配置兼容、终端字体与 Git 操作回归测试。

- feat(editor): add symbol-aware completion and UI refinements (e4facbe)
- docs(ai): make UI copy necessity check always active (8a3d71f)
- feat: expand Git workflows and polish editor customization (78e7aeb)

## v0.0.19 — 2026-11-27

- 首页“当前项目”下方新增一行最近项目快速切换卡片，展示最近 6 个项目；悬停查看完整路径，右键支持新窗口打开和移除最近记录。
- 新增统一 JSON 配置导出，支持本地文件和 URL 导入；缺失或损坏字段回退默认值，保留未知设置，导入前自动保存恢复副本。
- 新增配置自动同步开关，默认关闭；开启后选择备份文件夹，支持每天、每 3 天、每 7 天或每月保存，可覆盖最新文件或按日期时间保留，启动时补存到期备份。
- 关于页面仅在发现新版本时展示该版本更新说明；仓库长期保留 v0.0.10 起的完整真实历史，发布时自动生成最新说明与历史归档，更新清单仅携带本次说明。
- 终端标签支持关闭、关闭其他、关闭左侧、关闭右侧、关闭所有、关闭未运行、固定左侧、固定右侧和拖动排序；“关闭所有”显示红色。
- 双击终端标签栏空白处新增终端；全部关闭后，下次新建从“终端 1”开始。
- 顶部文件路径支持同级文件和可展开文件夹下拉，切换文件标签后在目录树靠上定位。
- 项目图标增加 2px 圆角，活动栏底部增加低调居中的动态版本号；全局鼠标样式按点击、文本编辑、禁用、忙碌和拖动用途调整，并写入项目规范。

- 新增 Go Live 本地 HTML 预览：底部入口、同窗口与多窗口服务隔离、多个独立端口、占用自动顺延、已启动服务下拉管理与停止；保存后刷新，关闭项目或窗口时回收，未使用时不启动服务，非 HTML 文件显示不可用提示。
- 新增 Alt 点击累加光标、Alt 拖动按行首/行尾/起始列插入光标，全程不选中文本；普通点击恢复单光标。
- 保留输入后延迟自动保存和开关，默认关闭，未命名文档不参与自动保存。
- 开发启动时从当前代码可达的版本标签自动同步应用版本，侧栏和关于页统一读取原生版本，修复旧的 0.0.1 显示。
- 修复 Git 行末注释影响空行和行尾光标定位；Alt 拖动遇到短行或空白区域时使用真实行尾，保留折行中的准确点击位置。
- 优化终端标签拖动跟随、邻居平滑让位和边缘滚动；配置导出页复用设置页的卡片与开关，Go Live 与 Git 操作图标统一居中并保留禁用提示。
- Git 文件行操作按钮垂直居中，右侧保留 2px 间距，修正丢弃修改图标的视觉偏移。
- 左侧 macOS 红绿灯按钮保持原来的纵向位置，整组向左移动 4px，鼠标悬停使用 pointer 手形光标，并修复原生刷新后光标还原的问题；顶部根目录图标与文件路径根据目录区项目名首字母的实际位置整体对齐。
- 设置 → 快捷键清单新增 Alt 多光标编辑说明，介绍 Alt 单击、拖动添加光标以及普通单击恢复单光标，支持搜索查看。
- 配置导入遇到超出日历范围的备份时间戳时回退默认值，避免异常配置导致保存失败。
- 同步主题的官方上游配色，明确标题栏、标签栏、状态栏与活动栏的独立颜色。
- 新增格式化工具版本与来源查询、rustfmt/Black 安装或更新入口，以及编辑器右键格式化菜单；保留缺失运行环境的手动指导。
- 聊天面板在切换标签时保持驻留，保留聊天状态并限制隐藏面板的交互。
- 目录定位支持分页查找深层文件，双击定位在折叠目录链稳定后保持文字水平与垂直居中；切换标签的靠上定位兼容同一流程。
- 编辑器查找不再自动使用已选文本作为搜索词，跳转结果在视口内居中。

- feat(welcome): add recent project quick switching (cf1e0e9)

## v0.0.18 — 2026-11-27

- docs(ai): slim routed docs and skills while keeping contracts (1eff9de)
- feat(blame): add GitLens-style content-aware current-line blame (28e6fdd)
- feat(theme): align palettes with official upstream themes (56a14fc)
- feat(format): add formatter install/update and editor menu (d9da4bc)
- fix(explorer): reveal paged tree targets and center them (4323c3b)
- perf(agent): keep chat panes mounted across tab switches (c00d499)
- fix(editor): stop seeding find query and center match jumps (97f4b55)
- test: repair release preflight fixtures and assertions (0518a6e)
- feat: add live previews, config backups and editor refinements (8dca50e)

## v0.0.17 — 2026-11-26

- 优化文件标签、更新操作、Git 右键菜单和 Agent 卡片交互。
- 新增点击行号区域查看 blame，Agent 图标跟随主题。
- 展示每轮 Agent 的文件改动，支持撤销最近一轮修改。
- 修复发布前检查问题，收紧仓库文档约束。

### Published release notes

**Full Changelog**: https://github.com/ilemon18/tide/compare/v0.0.16...v0.0.17

## v0.0.16 — 2026-11-26

- 新增 Git stash、stash pop 和重置操作。
- 新增编辑器差异边栏标记和导入路径跳转。

### Published release notes

**Full Changelog**: https://github.com/ilemon18/tide/compare/v0.0.15...v0.0.16

## v0.0.15 — 2026-11-26

- 统一任务与问题面板的显示开关，并简化卡片层级。

### Published release notes

feat(ui): merge tasks visibility into tasksEnabled and flatten cards

## v0.0.14 — 2026-11-26

- 统一任务与问题面板的显示开关，并简化卡片层级。

### Published release notes

feat(ui): merge tasks visibility into tasksEnabled and flatten cards

## v0.0.13 — 2026-11-26

- 优化快捷键录制和项目会话恢复。
- 简化聊天历史列表，支持按 Enter 确认删除。
- 优化项目标题区域，支持打开工作区外的文件。
- 新增活动栏显示开关，串行处理 Git 暂存区更新。
- 完善跨平台回归用例和 Agent 文档。

### Published release notes

test: harden platform-specific fixtures and tidy agent docs

## v0.0.12 — 2026-11-25

- 将聊天历史改为可调整宽度的侧边抽屉。

### Published release notes

feat(agent): dock chat history as a resizable side drawer

## v0.0.11 — 2026-11-25

- 新增可搜索的项目聊天历史页面。
- 修复 blame 悬浮提示和 Agent 聊天状态稳定性。
- 优化提问卡片与计划卡片样式。

### Published release notes

feat(agent): restyle question and plan cards

## v0.0.10 — 2026-11-24

- 新增聊天历史删除，优化设置页面交互。
- 改善 macOS DMG 安装体验。
- 修复聊天自动跟随滚动，移除空文件夹占位提示。

### Published release notes

fix: preserve chat scroll following and hide empty folder hints
