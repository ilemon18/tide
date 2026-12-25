# Tide — Agent Rules (mandatory)

1. Always read [context](./.ai/context.md). For unknown paths start with `pnpm docs:route --query "task"` and locate code.
2. Run `pnpm docs:route <paths>`. Load matching docs and only relevant links.
3. Search targeted paths first. Load skills only on explicit triggers or required UI-copy checks.
4. Follow [polish-ui-copy](./.ai/skills/polish-ui-copy/SKILL.md) for UI text. Keep actions, decisions, recovery and risk. Cut repetition and decoration.

## Run policy

Run checks, builds or tests only on explicit request. CI may run tests. For requested GUI acceptance use
`pnpm acceptance:dev` to clean outputs/installers, keep Cargo's cache and start Tauri dev. Leave smoke
tests to the user. Routing is read-only. `pnpm docs:sync` only regenerates the index.

## User-triggered gates

- Verify / check / 校验 / 收尾: complete [verify](./.ai/skills/verify/SKILL.md); partial runs do not count,
  and it creates no artifact without a build request.
- Release check / 发布前检查 / 打包前检查: run [release-check](./.ai/skills/release-check/SKILL.md); it never
  commits/tags/pushes/publishes, and installers need separate agreement. `pnpm release:check` requires this trigger.

## Writing defaults

Update the owning routed doc and [checks](./.ai/checks.md) guard map when paths, guards or contracts change.
Document each durable rule once. Cite code for limits. Omit implementation notes and test inventories.
Write tests with implementation. Extend existing cases for distinct behavior or risks. Avoid duplicate coverage,
CSS snapshots and DOM structure assertions. Preserve safety, recovery, race and migration guards.
Run `compact-ai-docs` or `compact-ai-test` cleanup only on request.

## Development standards

- Favor responsiveness and budgets; verify Windows WebView2 with [this check](./docs/windows-responsiveness-check.md).
- Keep history linear: rebase upstream before commit; avoid merges unless requested. Prefer configuration, ask
  about unresolved decisions, and require a changelog before commit/release, backfilled from history.
