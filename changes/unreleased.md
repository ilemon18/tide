# Unreleased

- Hide the reserved HEAD lane until a real branch path reaches it, removing the extra leading segment when newer branch tips converge on HEAD.
- 修复 Agent 选项卡片的自定义回答输入框在中文输入法选字时按 Enter 误提交的问题；组合确认 Enter 不再发送，下一次独立 Enter 才提交。
- 历史会话操作菜单新增 Fork：可直接从已保存会话创建原生会话分支并打开，无需先恢复原会话。
- 历史会话标题栏新增更多操作：二次确认后可删除当前项目的全部会话并清空记录。
- Git 源代码管理文件较多时改用随滚动淡入的覆盖式滚动条，不再占用列表宽度，滚动条隐藏或出现时界面宽度保持稳定。
- macOS 支持将文件夹拖到 Dock 中的 Tide 图标直接打开对应项目：冷启动只在单一窗口打开该文件夹（不再同时恢复上次项目），已打开的项目会聚焦现有窗口。
- 修复发布前测试：Agent 历史页测试 mock 补齐 `interjecting` 状态；Git 图跟踪徽标断言改为新的实心底色（bg-success / bg-warning）。
