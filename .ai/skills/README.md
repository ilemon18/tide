# Tide skills

`.ai/skills/` is the only canonical implementation. `.claude/skills/` and `.codex/skills/` hold thin
discovery wrappers, and `.agents/skills/` links to the Claude wrappers. Edit a procedure here; never copy it
into a wrapper.

## Choose a skill

| Skill | Use when | Owns | Does not do |
|---|---|---|---|
| [polish-ui-copy](./polish-ui-copy/SKILL.md) | Any user-visible string changes; explicit 精简文案 / 优化文案 | Copy triage, six locale catalogs, essential warnings and recovery text | Run gates, change behavior, rewrite unrelated copy |
| [compact-ai-docs](./compact-ai-docs/SKILL.md) | 压缩 AI 文档 / 精简 AI 上下文 / optimize AI docs | Triage and compress routed AI docs while preserving contracts | Rewrite code/skills, run gates |
| [compact-ai-test](./compact-ai-test/SKILL.md) | 精简测试 / 清理冗余测试 / 删除历史遗留测试 | Triage and delete low-value, redundant or legacy tests while preserving core contracts | Change production behavior, hide tests, run gates |
| [git-commit-message](./git-commit-message/SKILL.md) | commit / 提交代码 / 生成提交信息 | English message, subject-only commit, body shown in the reply | Push, tag, amend, bypass hooks |
| [tide-macos-qa](./tide-macos-qa/SKILL.md) | Explicit `$tide-macos-qa` only | Native macOS UI and performance, fixes and regression | Automatic runs, packaging, publication |
| [verify](./verify/SKILL.md) | verify / check / 校验 / 收尾 | Local checks, targeted tests, fixing failures | Build, package, launch the GUI, release |
| [release-check](./release-check/SKILL.md) | 发布前检查 / 打包前检查 | Release preflight, verification, build, Rust tests; optional installer after consent | Commit, tag, push, publish |
| [tide-release](./tide-release/SKILL.md) | release / 发布 / 发版 / 打包发布 | Main-only guard, version, gate orchestration, changelog, one commit, tag, atomic push | Force or move tags, build installers, publish directly |

## Request routing

| Request | Skill |
|---|---|
| “Trim this dialog copy” / “精简这个弹窗文案” | `polish-ui-copy` |
| “Compact the AI docs” / “压缩 AI 文档” | `compact-ai-docs` |
| “Compact the tests” / “精简测试” / “清理历史遗留测试” | `compact-ai-test` |
| “Commit this” / “提交一下代码” | `git-commit-message` |
| “执行 $tide-macos-qa” | `tide-macos-qa` |
| “Check it” / “校验一下” | `verify` |
| “Release check only” / “发布前检查，但先别提交” | `release-check` |
| “Release it” / “发版” | `tide-release` |

## Composition

```text
polish-ui-copy       UI copy only
compact-ai-test      test-suite pruning only
git-commit-message   commit only
tide-macos-qa        explicit native acceptance and regression -> verify (full mode)
verify               local gate
release-check        release-check -> verify
tide-release         release-check + verify + git-commit-message -> tag + push
```

`tide-release` is an orchestrator, not a second copy of the other gates. `release-check` may build a
disposable installer only after explicit consent; the tag push owns real installers and publication.

## Change a skill

1. Edit `.ai/skills/<name>/SKILL.md`.
2. Update `.claude/skills/<name>/SKILL.md` and `.codex/skills/<name>/SKILL.md` with the same name and
   description, one canonical link, and no procedure.
3. Keep `.agents/skills/<name>` linked to `../../.claude/skills/<name>`.
4. Add `.codex/skills/<name>/agents/openai.yaml` only when Codex interface metadata is useful.
5. Update this table. If the wrapper or gate contract changes, update [checks.md](../checks.md) and its guard.

Wrappers are checked by `pnpm check:docs`: the description must match the canonical skill verbatim, and the
body may contain only a short pointer to the canonical file. Keep one source per rule; see
[AGENTS.md](../../AGENTS.md).
