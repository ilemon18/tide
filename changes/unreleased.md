# Unreleased

- Use white navigation and activity-bar surfaces across neutral light themes while preserving tinted palettes and raised panels.
- 中性浅色主题的文件树与活动栏统一使用白色背景，同时保留有色主题与抬升面板的原有配色。
- Use white popup surfaces across neutral light themes while preserving tinted and dark theme surfaces.
- 中性浅色主题的下拉、悬浮卡片、通知与弹窗统一使用白色背景，保留有色主题与深色主题的原有配色。
- Open a file on the Agent changes card to see what changed during that turn, even after later edits. Start a read-only review and return to the same card to undo selected files.
- 点击 Agent 改动卡片中的文件，查看本轮开始到结束时的差异，后续编辑不会混入。只读审查后，仍可回到原卡片勾选文件撤销。
- Undo stops if a selected file has unsaved edits or its content or staging state has changed since the turn ended. Deselect that file to undo the rest.
- 如果所选文件有未保存的编辑，或本轮结束后内容、暂存状态发生变化，Tide 会暂停撤销并指出冲突文件。取消勾选该文件后，可继续撤销其他改动。
