# Unreleased

- Git Graph: remote branch and tag single-clicks locate the target commit without closing the picker; double-click checks out after confirmation. Navigation keeps unrelated filters and sort order, and visibility toggles preserve the selected commit or HEAD. The detached-HEAD filter-row return button is removed; toolbar Reset returns to the saved or most recent local branch.
- Git menu excludes lock repair and original-branch recovery entries; toolbar Reset returns to a valid saved/recent branch, skips stale saved branches, aborts in-progress operations and protects untracked files.
- Git Graph More no longer duplicates the toolbar Reset action.
- 源代码管理的已改动文件行内恢复“放弃更改”按钮（红色弯箭头，位于暂存按钮之前），未跟踪文件不显示该按钮，避免把“放弃”变成删文件；破坏性操作仍走右键菜单的二次确认。
- 修复终端里 `git rebase -i`、`git commit` 等交互命令不打开编辑器的问题：启动的 shell 不再继承外部进程的 `GIT_EDITOR` / `GIT_SEQUENCE_EDITOR` 覆盖项，改为按 git 自身规则选用编辑器。
- 终端正文新增右键菜单：复制、以 HTML 格式复制、选择全部、粘贴、清除与终止终端，剪贴板改走原生接口，沙箱内也能读写；终止只结束进程，标签与屏幕内容保留并可重启。
- 第三方端点的 Claude 对话恢复前缀缓存命中：不再发送每请求都变的计费归属头，OpenAI 形态中转站（DeepSeek 等）因此能复用系统提示前缀，输入 token 按缓存价计费；官方 Anthropic 端点保持原样。
- 长对话不再越跑越卡：连续的思考与工具调用折叠成一行可展开的活动摘要，折叠内容不渲染，四百行的长轮次节点数从上千降到几十；回复里每条内容行只在自身变化时重绘，转写大小按记录缓存而不再在每次流事件里整体序列化，复制按钮改为点击时才拼接文本。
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
