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
  - src/lib/agentTasks*.ts
  - src/components/AgentTaskCenter*.tsx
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
- Rust authorizes sends, owns one active turn per chat, caps output/stderr and reaps process groups on completion,
  cancel, close or exit. Run ids/sequences reject stale events and Unicode batches flush before completion. Sends
  stay FIFO and restore a draft only if still owned. Questions/plans block prompt sends; session reset/restart
  controls join the same FIFO queue while work is active, run only at a successful turn boundary and never reach a
  provider. Failed controls stay at the queue head and later prompts wait behind them.
  Queued and active turns may carry bounded local display metadata for the macOS menu bar; aggregation and retention belong to
  [menu-bar.md](./menu-bar.md), never to a provider adapter or transcript.
- Tasks use owned tabs, no I/O. Cache draft presence only. Reuse rows on typing/streaming. Tick visible rows only.
  Filter by title/project name, count once, keep selection by chat ID. Decisions outrank latest-page results.
  Flag interruptions, held queues, failed or waiting backups and same-turn check issues. `resumeChat` never
  sends. Unsent opens the composer. Reply jumps can reveal dismissed continuation.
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
- Failures override completion. Replies are GFM with copyable code; HTML/remote images are rejected and links need a
  contained root. Contained `path:line` inline code opens the file; a bare filename resolves at the root first, then to a unique indexed match (ambiguous names never guess); clickable paths that resolve to directories open
  directly in the system file manager with no success message or editor tab. Fork clones through a selected message and hand-off through a selected reply
  into an idle chat; both carry bounded text once and preserve permissions. Hand-off drops the source session and
  missing pages stop paging.
- Write turns snapshot worktree/index before spawn and after reaping. `turnChanges` requests Git refresh before
  completion. Undo/review recheck latest loaded ownership, reject truncated/missing snapshots, warn on changed
  HEAD and never undo commits. Read-only `/review` preserves drafts, bounds input and omits patches from history.
  Git/terminal requests use separate read-only chats and preserve drafts. Attachments are validated before provider
  setup and encoded as quoted JSON; caps live in `src/lib/memoryBudget.ts`.
