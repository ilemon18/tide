---
summary: History, paging and persistence
scope:
  - .ai/agent-storage.md
  - src/lib/agentSession.ts
  - src/components/AgentHistoryPage*.tsx
  - src-tauri/src/agent/store.rs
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

## Ownership

Rust owns locked patches and cursors; the agent store owns loaded pages; `agentSession` restores
primary-window tabs. Keep transcript v:1 compatible. Shared agent flow: [agent.md](./agent.md).

## Storage

- Open/page/apply/list/clone merge patches, preserve unknown and unloaded data, and lock each file. Atomic
  writes reject invalid JSON or oversized documents without damaging originals; failed closes retry.
- History is an active-project right drawer; only the editor/terminal region narrows. Fetch on entry and
  discard summaries/obsolete reads on exit, root change or disabling `agentHistoryEnabled`. History can be
  disabled independently of Agent.
- Rust authorizes the root and streams summaries without bodies. Title search is trimmed, case-insensitive and
  literal; IDs are not searchable. Results sort by updated time and ID, then page with filtered total and next
  offset. Page size is owned by `src/store/agent.ts`; search resets to page one, IME debounce stays in the page,
  and bodies load on selection.
- Restore locks duplicates, revalidates root/lifetime/page epoch and preserves native options/pending gates
  without sending. It focuses an existing target, then the active same-root blank tab, last-focused blank tab,
  or a new Agent split. `isBlankChat` rejects transcripts, pages, sessions, summaries, usage, drafts, queues or
  conflicts; recheck after loading and preserve pane/position/pinning. An idle transcript opens at its
  newest loaded message: the pane settles to the end once, then parks there instead of continuously following.
- Deletion confirms and rejects running chats; Rust validates project ownership under the document lock. The
  drawer removes optimistically while writes drain and reads invalidate. Failure restores only that row;
  success preserves keyword/page and falls back one page only when the last row was removed.
- Initial and loaded windows, eviction and persistence limits are owned by `memoryBudget`/agent store. Persist
  before eviction/navigation, retain cursors/anchor, scan pending cards across history and flush tab state on
  hide/unload. Only completed questions persist a gate. In-place `/new` resets the message list and keeps chat
  id. A chat title comes from the first user-authored prompt; clear-context plan execution keeps that title
  across the reset, while `/new` still clears it.

## Snapshot persistence

- Replies snapshot optional provider attribution; keep v:1, reject invalid values and preserve the field
  through paging, reopen and cloning.
- Sent attachments preserve exact text/metadata through paging, eviction, reopen and cloning. Draft/queued
  attachments stay in memory; tab switches retain them and close releases them. `normalizeChat` rejects
  malformed records; Rust preserves unknown fields.

## Change map

Align Rust/IPC/frontend DTOs; partial saves retain unloaded records. Actions:
[agent-composer.md](./agent-composer.md); runs: [agent.md](./agent.md); gate: [checks.md](./checks.md).
