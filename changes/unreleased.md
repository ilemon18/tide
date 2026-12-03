# Unreleased

- 源代码管理的已改动文件行内恢复“放弃更改”按钮（红色弯箭头，位于暂存按钮之前），未跟踪文件不显示该按钮，避免把“放弃”变成删文件；破坏性操作仍走右键菜单的二次确认。
- 修复终端里 `git rebase -i`、`git commit` 等交互命令不打开编辑器的问题：启动的 shell 不再继承外部进程的 `GIT_EDITOR` / `GIT_SEQUENCE_EDITOR` 覆盖项，改为按 git 自身规则选用编辑器。
- 终端正文新增右键菜单：复制、以 HTML 格式复制、选择全部、粘贴、清除与终止终端，剪贴板改走原生接口，沙箱内也能读写；终止只结束进程，标签与屏幕内容保留并可重启。
- Git graph reference badges distinguish remote HEAD, show outlined overflow counts, follow HEAD/local/remote/tag priority, and retain readable ahead/behind counts on the selected branch. File rows open in the editor on double-click and provide reveal/path-copy actions; missing files cannot be opened or revealed.
- Simplified Git settings and menu access by removing raw config and `.gitignore` editor shortcuts plus diagnostic repair and branch-tip recovery menu items. Common commit-message input now uses the primary text color.
- Git graph reference rows now collapse tags first and lower-priority remote branches next when badge width is constrained, keeping local branches visible where possible. Branch and tag `+N` counters are separate; hovering either lists only that group's hidden refs. Added controls to locate the current branch and return to the top of history.
