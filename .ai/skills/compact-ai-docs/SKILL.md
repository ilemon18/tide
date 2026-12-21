---
name: compact-ai-docs
description: Compress and optimize Tide's AI documentation context only when asked to compact, trim, simplify or optimize AI docs / 压缩 AI 文档 / 优化 AI 文档 / 精简 AI 上下文. Preserves routing metadata, canonical skills and safety, persistence, recovery and compatibility contracts.
---

# Compact AI docs

Use only when explicitly invoked. Edit `.ai` area docs, not code/skills; not a verification gate.

## Keep

- Keep frontmatter `summary`, `scope` and `keywords` unless inaccurate.
- Keep routes/links, code owners, authorization/path containment, permissions, atomic writes, IPC/DTOs, cleanup, concurrency, migrations, errors, recovery and active staged work.
- Preserve `.ai/skills/**`, wrapper ownership and `CLAUDE.md`.

## Remove

- Remove test inventories, duplicate ownership, generic change-map/gate footers, implementation narration and visual pixels, durations, shadows or animation detail.
- Merge each contract into its owner and link once. Cite code/config for limits; keep unique safety rules even over a size target.

## Workflow

1. Inspect `git status --short`; preserve unrelated/staged work. Route unclear ownership with `pnpm docs:route --query "AI docs context"`.
2. Never hand-edit `.ai/context.md` generated routes; run `pnpm docs:sync` only after changing a summary.
3. Measure `.ai` Markdown, resident context and edited docs; targets: `.ai` ≤80KB, doc ≤6KB, bundle ≤30KB, context ≤2.5KB, resident ≤4.5KB. Report excess; keep unique rules.
4. Do not run gates, tests or builds unless separately requested. Report files, sizes and preserved contracts.
