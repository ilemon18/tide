---
summary: History, paging and persistence
scope:
  - .ai/agent-storage.md
  - src/lib/agentSession.ts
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
  existing chat, a same-root blank tab, else joins a chat pane; restored chats start at the newest message.
- Single delete confirms, rejects running chats and validates project ownership under the file lock. Bulk delete
  keeps every archived, open, running, locally locked or registered-turn chat and rechecks archive state under the
  document lock before removal; only returned ids lose local state. Optimistic removals and archive moves adjust both
  group totals/offsets, preserve filters and roll back only the affected row on failure. Open tabs never close.
- Persist before eviction/navigation and flush on hide/unload. Lightweight may unload idle persisted chats; active,
  running, queued, drafted, loading and open-tab work stays resident. Limits live in the store and `memoryBudget`.
- Provider attribution, reply `quote`, `forkedFrom` and one-shot `carryContext` are optional v:1 fields. Preserve
  through paging/reopen/cloning, reject malformed values, retain `carryContext` on retry and clear after the first
  accepted send or `/new`. Sent attachments preserve text/metadata; draft attachments stay in memory until close.
  `normalizeChat` rejects malformed records and Rust preserves unknown fields.
