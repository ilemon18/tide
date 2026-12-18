# Unreleased

- Skip all Git hooks for Tide-managed amend, rebase, merge, cherry-pick and revert operations; keep normal hooks for direct commits.
- Tide 发起的 amend、rebase、merge、cherry-pick 和 revert 操作跳过全部 Git hooks；直接提交仍按原配置运行 hooks。
