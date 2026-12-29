# Unreleased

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
