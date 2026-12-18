# Unreleased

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
