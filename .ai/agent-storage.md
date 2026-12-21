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

## Ownership

Rust owns locked patches and cursors; the agent store owns loaded pages; `agentSession` restores
primary-window tabs. Keep transcript v:1 compatible. Shared agent flow: [agent.md](./agent.md).

## Storage

- Open/page/apply/list/meta/clone merge patches, preserve unknown and unloaded data, and lock each file. Atomic
  writes reject invalid JSON or oversized documents without damaging originals; failed closes retry.
- History is an active-project right drawer; only the editor/terminal region narrows. The first page warms on
  chat idle and on history-button intent, keeps a bounded per-root cache across drawer closes, and revalidates
  in place while cached rows stay visible. Disabling `agentHistoryEnabled` drops it; history can be disabled
  independently of Agent.
- Rust authorizes the root. Default title search streams summaries and skips message values. Explicit message
  search scans user prompts and reply text for the latest match per chat, excluding tool output, thinking and
  attachments. Both modes trim and match literally without case, before pinned/time/ID ordering and paging.
  Only an explicit task filter or a nonempty message search loads same-root documents, one per lock. Return a
  bounded excerpt and message ID for hits. No separate index or transcript format change.
- Task status combines current-window runs and approvals with stored questions, plans and the latest reply.
  An orphaned run is stopped. Review counts files left after undo on that reply, without checking Git again.
- Search resets to offset zero. Keep filters through paging and ignore superseded reads. The drawer owns
  IME debounce and compact/detail row heights, the agent store owns page limits. Virtualize large lists at
  the current row pitch and keep `Load more` outside the spacer.
- Rename and pin patch only the transcript header under the document lock, preserve messages/unknown fields and
  leave `updatedAt` untouched. A closed chat uses that metadata IPC (rejected while a turn is registered);
  an open chat updates memory, its tab name and the normal save queue so a running transcript cannot
  overwrite the change. The history action menu forks saved chats through the native session: a closed row is
  read under the authorized root, running/pending gates block it, and a successful clone opens unpinned.
- Restore locks duplicates, revalidates root/lifetime/page epoch and preserves native options/pending gates
  without sending. It focuses an existing target, then the active same-root blank tab, last-focused blank tab,
  or joins an existing chat pane (primary first, otherwise secondary, otherwise primary) without disturbing the
  split; no split still opens the familiar file-left/chat-right layout. Row intent prefetches a bounded,
  short-lived transcript cache that restore promotes instead of reading again. `isBlankChat` rejects
  transcripts, pages, sessions, summaries, usage, drafts, queues or conflicts; recheck after loading and
  preserve pane/pinning. A restored transcript opens at its newest loaded message and stays pinned through
  late layout until the first reading gesture. Message hits pause following and center the target.
  Load a bounded cursor window for older hits only when the chat is idle.
- Single-chat deletion confirms and rejects running chats; Rust validates project ownership under the document
  lock. The drawer removes optimistically while writes drain and reads invalidate; `nextOffset` shifts with the
  removal, and failure restores only that row. A header action deletes other readable chats for the project while
  keeping every open chat tab plus chats running or holding a local operation lock; Rust also protects every
  registered turn. Only returned deleted IDs lose local state, no open tab closes, and success keeps the filters
  while reloading the current history window. Failure reloads that window to reconcile any partial deletion.
- Initial and loaded windows, eviction and persistence limits are owned by `memoryBudget`/agent store. Persist
  before eviction/navigation, retain cursors/anchor, scan pending cards across history and flush tab state on
  hide/unload. Lightweight mode shrinks history/transcript caches and can unload idle persisted chats; running,
  queued, drafted, loading and open-tab transcripts stay resident. Only completed questions persist a gate.
  In-place `/new` resets the message list and keeps chat id. A chat title comes from the first user-authored
  prompt; clear-context plan execution keeps that title across the reset, while `/new` still clears it. Pinning
  survives an in-place reset; a manual title follows the existing keep-title rule, and a fork does not inherit
  the source pin.

## Snapshot persistence

- Replies snapshot optional provider attribution; keep v:1, reject invalid values and preserve the field
  through paging, reopen and cloning.
- User turns may snapshot a bounded `quote` excerpt. Fork/hand-off headers may carry `forkedFrom` and a
  one-shot `carryContext`; persist all three as optional v:1 fields, drop malformed quotes, and clear
  `carryContext` after the first accepted send (retries keep it; `/new` clears it).
- Sent attachments preserve exact text/metadata through paging, eviction, reopen and cloning. Draft/queued
  attachments stay in memory; tab switches retain them and close releases them. `normalizeChat` rejects
  malformed records; Rust preserves unknown fields.

## Change map

Align Rust/IPC/frontend DTOs; partial saves retain unloaded records. Actions:
[agent-composer.md](./agent-composer.md); runs: [agent.md](./agent.md); gate: [checks.md](./checks.md).
