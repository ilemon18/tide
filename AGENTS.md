# Tide — Agent Rules (mandatory)

1. This policy is always active. Read [context](./.ai/context.md); route known paths with `pnpm docs:route <paths>` and load matching docs.
2. Before paths are known, use `pnpm docs:route --query "task"`, then locate code, confirm scopes and load only relevant linked docs.
3. Load skills only on explicit triggers or required UI-copy checks; search targeted paths first.
4. For UI copy, follow [polish-ui-copy](./.ai/skills/polish-ui-copy/SKILL.md): preserve actions, decisions, recovery and risk; remove repetition and decoration.

## Run policy

Edit code/docs/tests; run checks, builds or tests only on explicit request. Requested GUI acceptance uses
`pnpm acceptance:dev` to clean prior outputs/installers, preserve Cargo's cache and start Tauri dev; leave smoke
tests to the user. Write tests with implementation; run only on an explicit gate or CI. Routing is read-only;
`pnpm docs:sync` only regenerates the index.

## User-triggered gates

- Verify / check / 校验 / 收尾: complete [verify](./.ai/skills/verify/SKILL.md); partial runs do not count,
  and it creates no artifact without a build request.
- Release check / 发布前检查 / 打包前检查: run [release-check](./.ai/skills/release-check/SKILL.md); it never
  commits/tags/pushes/publishes, and installers need separate agreement. `pnpm release:check` requires this trigger.

## Maintenance

Update the owning routed doc and [checks](./.ai/checks.md) guard map when paths, guards or contracts change.
Keep one source per rule and cite code owners for numeric limits.

## Development standards

- Favor responsiveness and budgets; verify Windows WebView2 with [this check](./docs/windows-responsiveness-check.md).
- Keep history linear: rebase upstream before commit; avoid merges unless requested. Prefer configuration, ask
  about unresolved decisions, and require a changelog before commit/release, backfilled from history.
