# Unreleased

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
