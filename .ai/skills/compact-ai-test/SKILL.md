---
name: compact-ai-test
description: Compact Tide's test suite only when explicitly asked to prune, trim, simplify or remove redundant or legacy tests / 精简测试 / 清理冗余测试 / 删除历史遗留测试. Preserves safety, data integrity, concurrency, recovery, migration and critical workflow coverage; edits tests and routed docs only and never hides tests with skips, filters or allowlists.
---

# Compact AI test suites

只执行明确请求的测试精简。目标是减少低信号维护成本，不追求覆盖率百分比或固定删除配额。不要改生产行为、测试框架、脚本、CI 或依赖，除非任务同时明确要求。

## 开始前

1. 读取 `AGENTS.md`、`.ai/context.md`；用 `pnpm docs:route --query "test cleanup"`，再对已定位路径运行 `pnpm docs:route <paths>`，只加载相关 owner 文档。
2. 检查 `git status --short`。区分 staged、unstaged 和 untracked；保留已有用户改动与并发出现的文件，不使用 `stash`、`reset`、`checkout` 或覆盖写入。已有改动的测试默认排除，除非用户明确把它们纳入本轮。
3. 盘点测试：按 `src`、`scripts`、`site` 和 Rust 内联 `#[cfg(test)]` 统计文件、`test`/`it` 声明、最大套件和 owner 文档。静态统计不要求在编辑轮运行测试。
4. 先给候选分类：整文件删除、删测试块、只删断言、合并拆分文件、保留。不要按文件大小或数量直接下刀。

## 必须保留

- 安全与防数据损坏：路径包含/规范化、符号链接、权限、Trash/永久删除、Git index、stash、discard、revert、force-with-lease。
- 更新与持久化：下载/安装边界、URL/哈希/大小校验、部分文件清理、配置损坏恢复、未知字段、旧 schema 迁移和导入边界。
- 并发与生命周期：过期异步响应、关闭/重开竞争、取消、定时器/监听器/observer 释放、队列幂等和去重。
- Agent：CLI 协议解析、流式事件顺序、审批/问题门控、队列、取消、失败恢复和上下文预算。
- 用户恢复路径：IME/Enter、键盘与焦点恢复、保存冲突确认、破坏性操作确认、错误提示和重试。
- 生成物与发布守卫：图标生成、字体许可证/校验和、DMG/发布脚本、文档约束和网站安装包安全。

## 删除或压缩

- 纯视觉断言：具体 class、颜色 token、`color-mix` 字符串、像素坐标、居中/对齐/tone、动画帧和布局高度。
- DOM 结构断言：包装层级、固定标签、仅验证内部实现的重渲染次数、props 透传和精确子节点位置。
- 静态展示清单：设置项位于哪个分区、已删除控件不再存在、菜单项排列、纯标签/工具名映射。
- 历史影子实现：在测试里复制旧算法再与新实现比对；改用当前公开行为断言，找不到独立契约时删除。
- 实现顺序：只验证“先 prime 某目录再提交”等当前内部调用顺序，保留真正的竞态、原子提交和过期结果测试。
- 跨层重复：同一逻辑已在更低的纯函数或 store 层覆盖时，组件只保留一条关键集成路径。
- 简单字段复读：逐字段“默认值/保存一次”在两个边界完全重复时只留 owner 边界；旧 schema 迁移仍保留。
- 静态外观数据：整张硬编码调色板表、颜色顺序快照；保留槽位解析、未知 id 兼容、结构完整性和对比度。

## 判定细节

- 测试同时覆盖行为和外观时，只删外观断言，保留动作、禁用态、确认、错误和恢复结果。
- 删除历史包袱时区分“旧数据仍要迁移”和“旧 UI 不该再出现”：前者保留，后者删除。
- 整文件只有在没有独立契约、没有安全/清理保证且没有被其他守卫覆盖时才删除。
- 同一模块有多个测试文件时，优先按 owner 合并，不复制 helper、mock 或环境指令。
- Rust 的 Git、文件系统、更新、认证和协议测试通常是安全网，默认保留；只压缩明确的展示、颜色、格式和布局测试。
- 不要用 `.skip`、`.todo`、`.only`、测试筛选配置或永久 allowlist 隐藏测试；真正精简必须删除代码。

## 实施顺序

1. 先删整文件低价值测试，再删保留套件里的视觉/DOM 断言。
2. 再处理 theme、store、lib 和合并文件，最后处理 Rust 内联与 site 测试。
3. 每批删除后同步清理失效 import、mock 和仅被删除测试使用的 helper；保留共用 helper、`// @vitest-environment`、顶层 `await` 顺序和测试工厂的返回值。
4. 批量替换后检查相邻 `it`/`describe` 边界、EOF 空行和括号；不要因全局替换误改仍被其他测试使用的变量。
5. 合并测试文件时先写入 owner 文件并确认内容完整，再删除旧文件。
6. 只有 owner 文档直接列出被删文件时才更新 scope；`**` 或通配 scope 无需改。不要手改 `.ai/context.md`，也不要在未改变守卫、命令或 skill 契约时改 `.ai/checks.md`、`package.json` 或 CI。

## Tide 注意点

- 测试所有者：UI `src/`，脚本 `scripts/`，官网 `site/src/`，Rust 测试内联在 `src-tauri/src/`。
- `.vitest/json/output.json` 是运行产物，不手工编辑或当作源码清理。
- wrapper 规则：`.ai/skills/<name>/SKILL.md` 是唯一 canonical；`.claude/skills` 和 `.codex/skills` 只放同名同描述的薄入口；`.agents/skills/<name>` 链接到 `.claude` wrapper。
- 测试命令只在用户明确触发校验时运行：`pnpm test:frontend`、`pnpm site:test`、`node --test ...`、`cargo test --manifest-path src-tauri/Cargo.toml`；文档/skill scope 由 `pnpm check:docs` 验证。

## 静态收尾与报告

未明确请求校验时，不运行测试、构建或 `pnpm verify`。只做：

- `git diff --check`；
- `git diff --name-only` / 按路径审查 diff，确认没有生产文件或受保护改动被带入；
- `rg` 检查被删路径、测试名和文档 scope 的残留引用；
- 静态检查 unused import/helper、`skip`/`todo`/`only`，必要时只做语法解析而不执行项目门禁。

报告删除/合并的文件、保留的核心类别、文件/声明/行数变化、文档更新，以及“未运行测试/门禁”的状态。用户随后明确说“校验/检查/收尾”时，再按 `verify` skill 运行完整门禁和受影响测试。
