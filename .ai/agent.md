---
summary: Providers, turns, events and reply UI
scope:
  - src/lib/reviewNotes*.ts
  - src/components/AgentWorkspaceDialog*.tsx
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
  - src/components/ContextMenu*.tsx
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
# Agent execution

CLIs own auth/models/tools. Rust owns adapters/processes. The store owns queues/transcripts/UI. See [input](./agent-composer.md), [history](./agent-storage.md) and [voice](./voice.md).

- Merge GUI/login-shell PATH. Rank supported CLIs by version unless overridden. Opt-in root defaults store only CLI/provider/model/effort. Providers pair endpoints with `cli`. IPC sends `customProviderId`. Rust resolves URLs/secrets, keys stay in OS storage. Merge allowlisted shell auth/proxy/CA into child environments without logging. Apply saved key last. Cap global `agentCustomPrompt` on both sides and exclude from history.
- Rust authorizes one turn/chat, limits output/stderr and reaps groups on finish/cancel/close/exit. Reject stale run ids/sequences. Flush Unicode batches before completion. Failure wins. FIFO restores owned drafts only. Questions/plans block sends. Queue local reset/restart until successful turn boundary. Failed controls block FIFO. Exclude [menu-bar](./menu-bar.md) metadata from transcripts/adapters.
- Only explicit changes set permission defaults (`read-only`, `workspace-write`, `full-access`). Preserve across restore/hydration/fallback. Follow-ups read-only. Lock model/effort/permissions during runs. Allow cards verify window/run/request, persist before replying and grant one turn.
- Validate attachments before setup. Quote as JSON within `src/lib/memoryBudget.ts` caps. Write turns snapshot worktree/index before spawn and after reaping. For overlapping writable roots, list only successful provider-reported writes exclusive to that turn, requiring both rename paths. `turnChanges` requests Git refresh before completion. Undo/review require latest loaded ownership and complete snapshots. Warn on changed HEAD. Never undo commits. Read-only `/review` bounds input and excludes patches from history. Git/terminal requests use separate read-only chats. Preserve drafts.

## Tasks and review

- Header keeps search and optional history. Plus opens a fresh tab in the same project immediately, leaving the source chat and queue intact. More holds summary/browser attachment/project defaults. Dismissal keeps turn/quote.
- Tasks use owned tabs without I/O. Cache draft presence only. Reuse typing/streaming rows. Pause display timers for tasks, replies, history and verification in hidden windows. Refresh on visibility without pausing execution or alerts. Filter title/project, count once and select by chat ID. Decisions outrank latest-page results. Flag interruptions, held queues, failed/waiting backups and same-turn check issues. `resumeChat` never sends. Unsent opens composer. Reply jumps reveal dismissed continuation.
- Page summaries/search in place. Flag gaps/caps. Search loaded text mid-run. Track renames and latest unreverted marks. Diff recorded trees only. Copy bounded excerpts/paths/results locally. Only explicit send passes transient edits to fresh read-only chat.
- Labeled review icon with tooltip marks only applied files of a complete current turn. Preserve verification. Preview one snapshot file, reject late reads, retain indices, count applied only and wrap after accepted marks. Next unreviewed wraps without changing marks or undo selection. Alt+Up/Down navigates, Alt+Enter toggles. Share undo guards/confirmation. Preserve bulk selection. Append rows/edited failure logs without sending. Latest card resumes review or opens [Git](./git.md) independently.
- Verify separately. Confirm root commands, recheck script/turn each launch, require zero exit and reuse commands only. See [execution](./git-extensions.md) and [retention](./runtime.md).

## Replies

- Live background alerts exclude replay, cancellation and review edits. [Sounds](../src/lib/agentTaskSounds.ts) skip muted events and queued completions. Release the per-window cooldown on failed playback. Prioritize Plan questions/actions, input/approvals, failure, completion/review.
- Scope silence to accepted active-run events. Reuse unchanged history rows and pending decisions during streaming. Keep stable row keys across appends. Preserve reading anchors and signal new output until following. Follow commits immediately and share one deferred frame for late layout. Avoid deferred writes when pinned. Search after IME confirmation. Reuse only unchanged, independent Markdown prefixes. Bound tool previews before scanning for newlines and assemble full tool copies on demand. Retry missing chats with tab root. Missing pages stop paging.
- GFM allows code copy, rejects HTML/remote images and confines paths to root. Open `path:line` inline. Resolve bare names at root then unique index hit. Open directories silently in system file manager. Web links retain browser routing.
- Play local audio links/paths on request only. Bound authorized binary reads by `src-tauri/src/commands/fs.rs` `MAX_READ_BYTES`. One preview/window. Revoke blob on replacement/teardown.
- Fork through message or hand off through reply to idle chat. Carry bounded text once, retain permissions. Hand-off drops source session.
- Store review notes on the original turn. Validate paths and changed rows on restore, keep resolutions separate from review marks and follow explicit renames across loaded turns. Adding selected feedback to a draft never sends or resolves it. [Inspection](./browser.md) and [parallel worktrees](./git-extensions.md) share the project dialog.
