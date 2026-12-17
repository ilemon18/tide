# Unreleased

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
- Use Back and Forward in the tab bar to revisit files and reading positions. Customize both shortcuts and the sidebar toggle in Settings.
- 用标签栏的后退、前进按钮回到之前的文件和阅读位置。可在设置中自定义前进、后退和切换侧栏的快捷键。
