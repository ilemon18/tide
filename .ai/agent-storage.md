---
summary: History, paging and persistence
scope:
  - .ai/agent-storage.md
  - src/lib/agentSession*.ts
  - src/lib/agentRecovery*.ts
  - src/components/AgentHistoryPage*.tsx
  - src-tauri/src/agent/store.rs
  - src-tauri/src/agent/store/history.rs
  - src-tauri/src/commands/agent.rs
keywords:
  - history
  - persistence
  - paging
  - storage
  - 历史
  - 恢复
  - draft
  - 草稿
  - recovery
  - 分页
  - 持久化
---
# Agent history and persistence

Rust owns locked patches, cursors and atomic writes; the store owns pages; `agentSession` restores primary-window
tabs. Keep transcript v:1 compatible. Runs: [agent.md](./agent.md).

- File operations merge patches, preserve unknown/unloaded fields and lock each file. Writes reject invalid or
  oversized JSON without damaging originals; failed closes retry. History warms on idle/intent, caches per root and
  revalidates in place.
- Rust authorizes the root. Title search streams summaries; message search scans prompts/replies for the latest match,
  excluding thinking/tools/attachments. Search is literal and stable before filters/order/paging; only explicit task
  or message filters load same-root documents, one per lock. Task state combines active runs/approvals with questions,
  plans and the latest reply; orphaned runs stop. One scan partitions matching chats into independently paged pending and
  archived groups and returns an unfiltered pending count; filters apply inside both groups.
- `changes.reviewedPaths` records manual per-reply acknowledgements independently of undo and `updatedAt`.
  Only listed, non-reverted paths count. Skip local notices and trailing read-only `/review` pairs to find the
  source. Truncated lists remain pending review. Filtered history reconciles after save. Task metadata reports
  remaining and total files, duration and a question, plan or review target. Message search wins for navigation.
  Task links carry a one-shot review intent for the latest available snapshot. Stale and historical targets
  keep ordinary message navigation. The visible pane consumes the request.
- Rename/pin/archive patch only header metadata, preserve messages/unknown fields and leave `updatedAt` unchanged.
  Missing `archived` means pending. Open chats update memory/name/save queue; closed chats use metadata IPC. Fork blocks
  running/pending chats and opens unpinned and unarchived. Restore locks duplicates and revalidates root/lifetime/epoch before reusing options/gates. It prefers an
  existing chat, a same-root blank tab, else joins a chat pane. Even a quote-only draft prevents reuse.
  Restored chats start at the newest message.
- Single delete confirms, rejects running chats and validates project ownership under the file lock. Bulk delete
  keeps every archived, open, running, locally locked or registered-turn chat and rechecks archive state under the
  document lock before removal; only returned ids lose local state. Optimistic removals and archive moves adjust both
  group totals/offsets, preserve filters and roll back only the affected row on failure. Open tabs never close.
- Persist before eviction/navigation and flush on hide/unload. Lightweight may unload idle persisted chats; active,
  running, queued, drafted, loading and open-tab work stays resident. Limits live in the store and `memoryBudget`.
- Provider attribution, reply `quote`, `forkedFrom` and one-shot `carryContext` are optional v:1 fields. Preserve
  through paging/reopen/cloning, reject malformed values, retain `carryContext` on retry and clear after the first
  accepted send or `/new`. Sent attachments preserve text/metadata. `normalizeChat` rejects malformed records and Rust preserves unknown fields.
- `agentRecoverySync` checkpoints unsent work only with `agentRecovery` enabled in the primary window. One localStorage record per restored tab contains the draft, CodeMirror range, queue and pause flag. Store attachment snapshots and file paths, never image bytes or settings. Limits live in `memoryBudget.ts` and the native tab cap in `agent/store.rs`. Warn on invalid or oversized work. Never truncate a queue to fit.
- Within the cap, `agentSessionSelection` keeps covered drafts and queues, then waiting work, the active chat and
  other tabs in layout order. Focus never displaces unsent work. Show overflow in tasks and promote automatically
  when space opens. Track manual clearing across all open chats until the next edit, including those outside the cap.
- On a failed write, remove the stale copy and track only chat id, root and reason (limit, invalid content or storage).
  Notify on the first outstanding failure. The task center retries just that owned chat from live state, including
  selection and queue order, without sending or resuming. Session flushes retry storage failures once. Ordinary
  edits only retry changed chats. Success, consumption, close, manual clear and opt-out remove failure state.
- Restore after loading a matching transcript and checking chat id, open root lifetime, references and window budget. Keep newer work. Always hold restored queues until explicit user action. Opt-out clears all copies, and manual clearing leaves open work intact. Flush pending writes on hide, unload and update.
- `agentSessionClose` uses `agentBridge.unsentWork` in every window, independent of recovery settings. Count
  affected chats, drafts and queue entries without showing content. After a prompt, match tab, draft and queue
  identities even when counts are unchanged. Final close drops local recovery, draft, queue and pause immediately.
  The transcript can finish saving during the grace period in `agentSession.ts`.
- Only a persisted running turn without a final result on the newest page can offer continuation. Exclude compact runs. Require confirmation, recheck ownership, decision gates and permissions, and keep drafts and paused queues. Without a provider session, supply bounded visible dialogue once. Never replay tool actions or approvals on restore.
