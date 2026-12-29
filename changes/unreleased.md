# Unreleased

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
