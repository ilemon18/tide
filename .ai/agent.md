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
  - src/lib/agentModelFallbacks*.ts
  - src/lib/modelEffortProfiles*.ts
  - src/components/AgentProvidersSettings*.tsx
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

CLI auth/models/tools, Rust adapters/processes, store queues/transcripts/UI. [Input](./agent-composer.md), [history](./agent-storage.md), [voice](./voice.md).

- Merge GUI/login PATH. Prefer newer supported CLIs unless overridden. Root opt-in only CLI/provider/model/effort. Pair endpoints with `cli`. Send `customProviderId`. Rust resolves URLs/OS secrets. Silently merge allowlisted shell auth/proxy/CA, saved key last. Cap `agentCustomPrompt` both sides, omit from history.
- Codex capabilities follow the installed CLI app-server model/list, including the official default model and ordered per-model efforts. debug/models supplies context windows and serves as an older-CLI fallback; hidden models stay out. Probe without starting a turn; bound and reap the child. Claude Code uses its initialize model capability list (including aliases, Fable and per-model effort support), with no hooks, MCP or saved session during probing. Unavailable native catalogs retain conservative CLI defaults without inventing removed models. Custom endpoints use explicit discovered or configured efforts, then documented host/model/protocol profiles in modelEffortProfiles.ts; unknown relays use default-only. Empty capability means no strength control, absent means automatic. Gemini Chat-only APIs require compatible relays, not native Codex Responses. Model capability lookup reads only the saved endpoint, never a turn or another provider. Preserve raw Codex effort strings; Claude accepts its CLI vocabulary.
- Rust authorizes one turn/chat. Cap output/stderr, reap groups on finish/cancel/close/exit. Reject stale IDs/sequences. Flush Unicode before completion. Failure wins. FIFO restores owned drafts only. Plans/questions block sends. Reset/restart after turn success. Failed controls block FIFO. Exclude [menu-bar](./menu-bar.md) metadata from transcripts/adapters.
- Name new and forked Codex threads from Tide’s chat title or the first attachment label without directories. Send `thread/name/set` separately from the prompt and keep turns running if naming fails. On resume fill only blank names or legacy workspace-note titles.
- Explicit permission defaults survive restore/hydration/fallback. Read-only follow-ups. Lock model/effort/permissions during runs. Allow cards validate window/run/request, persist before reply and grant one turn.
- Validate attachments before setup. Quote JSON within `src/lib/memoryBudget.ts`. Snapshot worktree/index before write spawn and after reaping. Reserve canonical overlapping roots before spawning. Follow [composer decisions](./agent-composer.md) across windows. Shared turns attribute only provider-confirmed exclusive writes including both rename paths. Keep missing or partial evidence visible and block undo. `turnChanges` requests Git refresh before completion. Single-turn actions require latest loaded ownership and complete snapshots. Warn on HEAD change. Never undo commits. Bound read-only `/review`, omit patches from history. Separate read-only Git/terminal chats preserve drafts.

## Tasks and review

- Search and optional history. Plus opens same-project tab preserving source/queue. More groups summary/browser/defaults. Dismiss retains turn/quote.
- List owned tabs without I/O. Count the last surviving edits by path across loaded turns, unresolved notes and unacknowledged gaps. Cache draft presence, reuse streaming rows. Pause hidden clocks only, refresh on return. Filter title/project, count once, select chat ID. Decisions first. Flag interruptions, held queues, pending/failed backups and same-turn check issues. Resume never sends. Unsent opens composer. Jumps reveal dismissed continuation.
- Page in place, flag gaps/caps, search loaded text mid-run. Track renames/latest unreverted marks. Use recorded trees for historical patches. Bound local excerpt/path/result copies. Explicit sends alone transfer edits to fresh read-only chat.
- Open Task Changes explicitly. Preserve list selection, filters and focus. Compare [Git](./git.md) from the first recorded baseline, a selected turn or strictly after a named checkpoint. Never substitute a missing starting point. Keep only one bounded preview. Require unchanged chat, window, project lifetime and loaded owners before restoring. Update original rename owners together on full recovery. Clear the last review mark on partial recovery and invalidate verification.
- Labeled review with tip marks/counts applied files only on complete current turn. Preserve verification. Single preview rejects late snapshots, retains indices, wraps on mark. Next unreviewed wraps without edits. Alt+Up/Down navigates, Alt+Enter toggles. Share undo guards/confirmation, keep bulk selection. Draft rows/edited failures without sending. Latest card resumes or opens [Git](./git.md).
- Original-turn notes validate restored paths/changed rows and follow loaded renames. Separate resolutions and marks. Draft feedback without sending/resolving.
- Confirm root commands. Recheck script/turn per launch, require zero exit, reuse commands only. [Retention](./runtime.md). [Verification/worktrees](./git-extensions.md). Worktrees share [inspection](./browser.md) dialog.

## Replies

- No replay/cancel/review-edit alerts. [Sounds](../src/lib/agentTaskSounds.ts) skip muted events and queued completions. Free window cooldown on failure. Priority Plan decisions, input/approvals, failure, completion/review.
- Only accepted live events reset silence. Reuse unchanged history/decisions and stable row keys. Preserve anchors and signal unread output. Follow commits immediately, defer late layout one shared frame unless pinned. Search after IME. Reuse independent unchanged Markdown prefixes only. Bound tool previews before newline scans, assemble full copies on demand. Retry missing chats with tab root, stop on missing pages.
- GFM code copy, no HTML/remote images. Root-confined inline `path:line`, bare names via root then unique index. Directories silently in OS, web via browser routing.
- Explicit authorized local audio only (`MAX_READ_BYTES`, `src-tauri/src/commands/fs.rs`). One/window. Revoke blobs on replace/close.
- Fork through message or hand off through reply to idle chat. Bounded text once, same permissions. Handoff drops source session.
