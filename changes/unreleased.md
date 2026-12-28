# Unreleased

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
