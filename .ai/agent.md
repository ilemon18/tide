---
summary: Providers, turns, events and reply UI
scope:
  - .ai/agent.md
  - src/store/agent.ts
  - src/store/agent.test.ts
  - src/lib/agentBridge.ts
  - src/lib/agentTurnChanges*.ts
  - src/lib/agentEvents*.ts
  - src/lib/agentUsage*.ts
  - src/lib/agentCompact*.ts
  - src/lib/agentContextLimit*.ts
  - src/lib/agentDuration.ts
  - src/lib/agentLinks*.ts
  - src/components/ChatPaneHost*.tsx
  - src/components/AgentChat*.tsx
  - src/components/AgentProjectDefaults*.tsx
  - src/lib/agentProjectDefaults*.ts
  - src/components/AgentMessage*.tsx
  - src/components/AgentMarkdown*.tsx
  - src/components/AgentStreamText*.tsx
  - src/components/AgentTurnStatus*.tsx
  - src/components/AgentSpinner*.tsx
  - src/components/AgentTabStatus*.tsx
  - src/components/AgentProviderIcon*.tsx
  - src/components/AgentModelDialog.tsx
  - src/components/AgentContextUsage*.tsx
  - src/components/AgentTurnChanges*.tsx
  - src/components/AgentReplyActions*.tsx
  - src/lib/agentReplyContext*.ts
  - src/components/ContextMenu.tsx
  - src-tauri/src/commands/agent.rs
  - src-tauri/src/agent/mod.rs
  - src-tauri/src/agent/providers.rs
  - src-tauri/src/agent_providers.rs
  - src-tauri/src/commands/secrets.rs
  - src-tauri/src/commands/agent_probe.rs
  - src/lib/customProviders.ts
  - src/lib/customProviders.test.ts
  - src-tauri/src/agent/claude.rs
  - src-tauri/src/agent/codex.rs
  - src-tauri/src/agent/catalog.rs
  - src-tauri/src/agent/transport.rs
keywords:
  - agent
  - provider
  - turn
  - stream
  - permission
  - usage
  - 代理
  - 协议
  - 权限
  - 流式
  - 用量
  - 供应商
  - endpoint
---
# Agent execution and replies

## Ownership

CLIs own auth, models and tools; Rust owns processes; the agent store owns queues and UI. Discovery merges the
GUI and interactive login-shell PATHs. Valid `CODEX_CLI_PATH` / `CLAUDE_CLI_PATH` overrides win; otherwise
supported candidates with readable semantic versions are ranked newest first. A forced provider rescan refreshes
the login-shell snapshot and invalidates model catalogs. New chats refresh the catalog; failed probes keep the
saved model. Input: [agent-composer.md](./agent-composer.md); history: [agent-storage.md](./agent-storage.md).

## Project defaults

- Opt in per root in the chat header. Local storage holds only CLI, optional saved provider ID, model and
  effort. Later changes stay local to that root. A failed write leaves global defaults untouched.
  New chats and `/new` use the project selection. Disabling leaves existing chats and permission modes intact.
- An unavailable CLI or endpoint prompts reselection. Automatic Git and terminal requests must stop before
  sending context to a fallback provider. Plan continuation keeps the original chat configuration.

## Custom providers

- A provider is an endpoint, not a protocol: `cli` names the binary. Rust resolves settings and secrets per
  request; requests carry only `customProviderId`, never a URL or token.
- Models may set `contextWindow` and, for Claude, `maxOutputTokens`; invalid values are dropped, not clamped.
- Model settings look up a window on click: Codex first matches `codex debug models` (`context_window`), then
  Rust queries only the saved endpoint's model metadata (`/v1/models` for Claude, `/models` plus
  provider-specific paths for Codex). Exact id match, valid context fields only, never output limits; failure
  leaves manual entry unchanged and no third-party catalog is contacted.
- Codex needs a temporary `model_catalog_json` from `agent/catalog.rs`, derived from `codex debug models`;
  preserve built-ins and write only to Tide's cache. Failure means no override. Injection always uses
  `responses`; Codex rejects `wire_api = "chat"`.
- Claude clamps unknown models. `claude::launch` adds `[1m]` only for windows of at least one million. Reply
  ceilings use `CLAUDE_CODE_MAX_OUTPUT_TOKENS`; Codex has no equivalent.
- `base_for_cli` owns the URL rule: Claude appends `/v1`, Codex keeps the versioned base. Third-party Claude
  bases disable the billing attribution header; Anthropic bases keep it.
- Keys live in the OS secret store; settings carry only `hasApiKey`, and provider deletion deletes the key.
  Empty keys use the CLI's own login. If Tide's GUI environment omits an allowlisted auth/config variable,
  Rust fills it from the user's interactive login shell for that child only. This includes proxy and CA settings
  and cloud-provider credentials. It never logs those values, and a saved custom-provider key is applied
  afterward so it takes precedence. `CODEX_HOME` (default `~/.codex`) and `CLAUDE_CONFIG_DIR` (default
  `~/.claude`) select user skill roots; the picker also scans project `.agents/skills` / `.claude/skills` and
  user `~/.agents/skills`. It skips unreadable directories and oversized skill files; the scan limits live in
  `src-tauri/src/agent/skills.rs`. User roots follow this shell rule.
- Version, fork-capability and model-catalog probes use the same merged child environment as a turn. Catalog
  reads have a timeout and degrade to no override rather than blocking or failing a send.
- Codex prefers readable per-model effort levels; unknown models and failed discovery offer only `low`, `medium`,
  `high` and `xhigh`. Stale persisted values are normalized before sending. Claude's fallback is unchanged.
- Provider models replace the CLI catalog in pickers. `knownModelIds` protects hand-typed ids. Switching CLI
  clears the endpoint; switching endpoint clears the resumed session. `PROVIDER_LIMITS` bounds counts, fields
  and HTTP(S) URLs.

## Custom prompt

- `agentCustomPrompt` is settings-level, global and empty by default; `store/settings.ts` caps the saved value
  at 8000 characters and Rust repeats the cap when building instructions. Blank text leaves the workspace
  boundary note unchanged.
- `agent_send` reads the saved prompt each turn. Claude receives it through `--append-system-prompt`; Codex
  app-server has no system-prompt flag, so `system_instructions` travels before the stdin prompt. Custom
  providers inherit the same path through their Claude/Codex CLI. The text reaches the model but is never
  written into chat history.

## Turns and events

- `agent_send` authorizes the root and sends the prompt on stdin. Rust owns the turn limit, one turn per chat,
  process-group cleanup and matching-run release. Invalid UTF-8 on a pipe is decoded lossily; ANSI terminal
  controls and consecutive duplicate stderr lines are removed. The stderr pipe forwards at most 200 lines;
  individual diagnostic events are capped at 8192 characters. A specific transport failure or CLI diagnostic
  is not followed by a redundant generic early-EOF failure. EOF or error never means success.
- Context exhaustion is not retryable. Detection uses structured and known provider failures, never a
  percentage, and excludes rate limits and auth errors. A measured full window warns; an unknown window is
  never assumed full.
- Compaction bypasses the question/plan gate only while full, avoiding a deadlock where answering cannot
  fit. `/compact` creates a new session from a bounded newest-first summary.
- Run id and sequence reject stale events. Batches flush before structure/end and preserve Unicode. Sends use
  FIFO: success keeps newer drafts, failure keeps session and queue. Questions and plans block sends;
  incomplete streams do not. Queued interjections wait for launch, cancel and Done. Running chats cannot close.

## Permissions

- Persist `permissionMode=read-only/workspace-write/full-access`; legacy missing stays writable. Explicit
  choices update defaults; restore/hydration/provider fallback never overwrite them. Follow-ups force
  read-only; runs lock model, effort and permissions.
- Codex maps to read-only/never, workspace-write/on-request and danger-full-access/never. Claude maps to plan,
  acceptEdits and bypassPermissions; Claude modes are not OS sandboxes. Allow cards validate window, run and
  request ownership, persist before responding and last one turn.

## Replies and usage

- Failures override completion. Replies use GFM and copyable code, reject HTML and remote images, and accept
  only contained root links. Inline code that names a contained file or `path:line` reference opens that file at
  the line; routes, dotted lookups, URLs and outside paths stay plain code.
- Reply actions appear only after the turn stops running. A completed reply ends in Copy / Reply / Fork / Hand off
  plus its visible duration and local completion time; stopped and failed replies keep Copy / Reply and their full
  status text with duration when recorded, but no branch actions. Reply quotes an excerpt into the composer. Fork and
  hand-off clone the stored transcript only through that reply, open an idle chat beside the source, and carry the
  visible user/assistant text as a one-shot bounded context on the first send. Earlier pages are loaded when
  available; a null or empty page response stops paging and keeps the cached transcript through the selected reply.
  Hand-off switches provider and drops the source endpoint/session; both preserve the semantic permission mode.
- User turns keep the palette-derived `bg-agent-user` bubble flat; the overlay copy control adds no shadow.
- Conversation cards, fields, chips and Markdown blocks use the semantic agent surfaces so light themes stay
  lighter than generic panels while dark themes keep their established panel contrast.
- History reads deduplicate while active; deletion invalidates in-flight reads before a silent refresh so a
  delayed summary response cannot restore a removed chat.
- `ChatPaneHost` mounts only the active enabled chat; inactive panes release while the store keeps messages,
  drafts, queues and running turns.
- Following pauses on upward wheel, touch, keyboard and scrollbar input and resumes on send, jump or
  return-to-end; completion settles only while following. A restored or newly loaded transcript starts at
  the newest message and stays pinned through late layout until the first reading gesture.
- Stream events replace only touched items; rows are memoized and copy text serializes on click. Every
  loaded row participates in layout so `scrollHeight` and the native scrollbar stay exact; the store owns
  the transcript cap. Reasoning, tool and output rows fold unless short; meaningful content never folds.
  A stalled turn shows silent-work status, pending approval first.

## Turn changes and undo

- Write-capable turns snapshot before spawn and after reaping. `turnChanges` precedes `done`, which requests
  coalesced repository reconciliation. The card shows net changes, including concurrent edits during the turn.
- Keep both worktree and index tree IDs with the summary. Preview one bounded, read-only turn diff on demand.
  Missing worktree snapshots leave only the labeled current-diff fallback. See [git.md](./git.md).
- Only the latest loaded turn can offer undo or review. `latestChangeMessage` skips trailing read-only review
  pairs without changes. Recheck ownership after confirmation and async work. Block undo for truncated lists
  or missing snapshots. Confirm selected files and staging effects, warn on changed HEAD and keep commits.
  Track completed rows by new path in `revertedPaths`. Set `revertedAt` only after all rows are restored.
- Review preserves the composer draft and sends remaining paths plus a bounded snapshot patch to a read-only
  `/review`. Oversized diffs use tree IDs, legacy cards use paths. Keep patch bodies out of Tide history.

- [Git tasks](./git-ui.md) and [terminal analysis](./terminal.md) open a separate read-only chat on
  request. Preserve drafts and permission defaults. Keep captured input in the launch prompt only.

## Snapshot transport

Attachments are validated before provider setup and serialized as quoted JSON; caps mirror
`memoryBudget.ts`. Browser snapshots use the same path ([browser.md](./browser.md)).

## Change map

Coordinate Rust emitters, reducers and IPC types; keep schemas and cleanup. Gate: [checks.md](./checks.md).
