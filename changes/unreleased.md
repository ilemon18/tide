# Unreleased

- Keep Git Graph scope and ref filters during visible branch/tag jumps, relaxing only filters that hide the target.
- Git Graph 分支/tag 跳转会保留当前筛选；只有目标被筛掉时才逐步放宽对应条件。
- Align Git Graph selection anchors, pending jumps and filtered tip fallback with GitGT across both date orders.
- 从 diff 打开工作区文件时定位当前可见代码行，不再固定跳回首处改动。
