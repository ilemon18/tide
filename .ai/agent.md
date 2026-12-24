---
summary: Providers, turns, events and reply UI
scope:
  - .ai/agent.md
  - src/store/agent.ts
  - src/store/agent.test.ts
  - src/lib/agentBridge.ts
  - src/lib/agentTurnChanges*.ts
  - src/lib/agentVerification*.ts
  - src/store/agentVerification*.ts
  - src/components/AgentVerification*.tsx
  - src/lib/agentTask*.ts
  - src/components/AgentTask*.tsx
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
  - tasks
  - 任务总结
  - 任务中心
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

CLIs own auth/models/tools; Rust owns process lifetime, provider adapters and cleanup; the store owns queues,
transcripts and UI. Input: [agent-composer.md](./agent-composer.md); history: [agent-storage.md](./agent-storage.md).

- Discovery merges GUI/login-shell PATH and ranks supported CLIs by version unless overridden. Project defaults are
  opt-in per root and store only CLI, provider, model and effort. A provider is an endpoint plus `cli`; IPC sends
  `customProviderId`, Rust resolves URLs/secrets and keys stay in the OS store. Child environments merge allowlisted
  login-shell auth/proxy/CA values without logging and apply a saved key last. `agentCustomPrompt` is global,
  frontend+Rust capped and never stored in chat history.
- Rust authorizes one turn per chat, caps output/stderr and reaps process groups on completion, cancel, close or
  exit. Run ids/sequences reject stale events. Flush Unicode batches before completion. FIFO sends restore owned
  drafts only. Questions/plans block sends. During work, local reset/restart controls queue until a successful
  turn boundary. Failed controls block the queue at its head. Bounded [menu-bar](./menu-bar.md) display metadata
  stays local to queued/live turns, outside transcripts and adapters.
- Tasks use owned tabs, no I/O. Cache draft presence only. Reuse rows on typing/streaming. Tick visible rows only.
  Filter by title/project name, count once, keep selection by chat ID. Decisions outrank latest-page results.
  Flag interruptions, held queues, failed or waiting backups and same-turn check issues. `resumeChat` never
  sends. Unsent opens the composer. Reply jumps can reveal dismissed continuation.
  Task rows may mark all applied files in one complete current turn reviewed without changing verification.
- Task summaries page on demand without moving the chat. Flag gaps and truncation. Follow renames and use each
  file's latest unreverted review mark. Diffs compare recorded trees only. Copy bounded reply excerpts, paths and
  results locally. Only explicit send passes edited text as transient data to a fresh read-only chat.
- Alert only on live background transitions to waiting, failure or completion, including review. Skip foreground
  chats, replay, cancellation and review edits. Settings own the opt-out. The macOS menu remains independent.
- Preview one snapshot file, ignoring late reads. Keep original indices and count applied files only. Advance
  and wrap on accepted marks. Alt+Up/Down navigate, Alt+Enter toggles. Share undo guards and confirmation,
  preserving bulk selection. Append selected rows or edited failure logs to the draft without sending.
  The latest card resumes review or opens [Git](./git.md) independently of undo selection.
- Verify separately from review. Confirm root commands, recheck script and turn before each launch. Require
  zero exit for success. Reuse commands only. [Execution](./git-extensions.md), [retention](./runtime.md).
- Permission modes are `read-only`, `workspace-write` and `full-access`. Explicit changes update defaults; restore,
  hydration and fallback never overwrite them. Follow-ups use read-only; runs lock model, effort and permissions.
  Allow cards validate window/run/request ownership, persist before replying and grant one turn.
- Reuse transcript rows on draft edits. Retry missing chats with the owning tab root.
- Failures override completion. GFM replies allow code copy, reject HTML/remote images and constrain links to the
  root. Inline `path:line` opens files. Bare names prefer root then a unique index hit. Directories open silently
  in the system file manager. Fork through a message or hand off through a reply to an idle chat. Both carry
  bounded text once and preserve permissions. Hand-off drops the source session. Missing pages stop paging.
- Write turns snapshot worktree/index before spawn and after reaping. `turnChanges` requests Git refresh before
  completion. Undo/review recheck latest loaded ownership, reject truncated/missing snapshots, warn on changed
  HEAD and never undo commits. Read-only `/review` preserves drafts, bounds input and omits patches from history.
  Git/terminal requests use separate read-only chats and preserve drafts. Attachments are validated before provider
  setup and encoded as quoted JSON; caps live in `src/lib/memoryBudget.ts`.
