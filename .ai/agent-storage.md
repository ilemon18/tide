---
summary: History, paging and persistence
scope:
  - .ai/agent-storage.md
  - src/lib/agentSession*.ts
  - src/lib/agentRecovery*.ts
  - src/components/AgentHistoryPage*.tsx
  - src-tauri/src/agent/store.rs
  - src-tauri/src/agent/store/history.rs
  - src-tauri/src/agent/store/segments.rs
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

Rust authorizes roots and owns cursors, per-file locks and atomic patch merges. Preserve unknown/unloaded fields. Reject invalid or oversized JSON without damaging originals. Retry failed closes. The store owns pages. Merge overlapping pages by first occurrence and retain the requested edge within the working budget, including one oversized message. See [execution](./agent.md).

## History

- Warm per-root caches on idle/intent and revalidate in place. Share same-root transcript reads on open. Bound hover reads by `agentTranscriptPrefetch` and expire unused pages per `AGENT_PREFETCH_CHAT_TTL_MS`. Removing a root invalidates its history and late prefetch replies without dropping pending writes. Stream titles from summaries. Search latest prompt/reply matches excluding thinking, tools and attachments. Literal stable search precedes filtering, sorting and paging. Only explicit task/message filters load same-root documents, one per lock. Partition pending/archive in one scan with independent filters/pages and unfiltered pending count.
- Derive tasks from live runs/approvals, questions, plans and latest reply. Stop orphaned runs. Report remaining/total files, duration and question/plan/review target. Message matches win navigation. Visible pane consumes one-shot review intent only for latest available snapshot. Stale/historical targets navigate normally.
- `changes.reviewedPaths` tracks manual reply acknowledgements independently of undo and `updatedAt`. Count listed unreverted paths only. Skip local notices and trailing read-only `/review` pairs when locating source. Truncation stays pending. Reconcile filtered history after save.
- Rename/pin/archive patch headers only, preserving messages and `updatedAt`. Missing `archived` means pending. Update open chat memory/name/save queue, use metadata IPC for closed chats. Block running/pending forks. Forks start unpinned and unarchived.
- Lock duplicate restores. Recheck root/lifetime/epoch before reusing options/gates. Prefer existing chat, then same-root blank tab without drafts (including quotes), else join chat pane. Show newest message.
- Confirm single deletion, reject running chats and verify ownership under lock. Bulk deletion skips archived, open, running, locally locked and registered-turn chats. Recheck archive under document lock. Clear only returned ids. Optimistic deletion/archive adjusts both totals/offsets, preserves filters and rolls back affected rows only. Keep tabs open.

## Persistence and recovery

- Keep v:1 optional provider attribution, `quote`, `forkedFrom` and one-shot `carryContext` across paging/reopen/clone. `normalizeChat` rejects malformed data. Retain context on retry, clear after first accepted send or `/new`. Preserve sent attachment text/metadata.
- `store.rs` applies `MAX_CHAT_BYTES` to each legacy file, index or isolated message. Larger transcripts publish immutable chat-local batches before atomically replacing the index. Keep the prior generation readable until publication. Page by indexed message sizes, preserve pending gates outside the page and stream filtered history one batch at a time. Forks own independent batches. Reclaim retired batches only after commit or deletion.
- Ordinary checkpoints omit only unchanged messages from the last successful write in the same chat lifetime. Validate required IDs under lock before writing. A null apply reply requests a full loaded snapshot. Failures invalidate the baseline. Reuse returned metadata only for the current idle snapshot, preserving visible messages and paging edges.
- Persist before eviction/navigation. Flush on hide/unload/update. Lightweight may unload persisted idle chats within store and `memoryBudget.ts` limits. Retain active, running, queued, drafted, loading and open-tab work.
- Only main with `agentRecovery` enabled checkpoints via `agentRecoverySync`. Per restored tab store draft, CodeMirror range, queue, pause flag, attachment snapshots and paths in localStorage. Exclude image bytes and settings. Respect memory and `agent/store.rs` caps. Warn on invalid/oversized work. Never truncate queues.
- `agentSessionSelection` prioritizes covered drafts/queues, waiting work, active chat, then layout order. Focus cannot displace unsent work. Show overflow in tasks and promote as space opens. Manual clearing preserves live work and suppresses checkpoints until next edit even outside cap. Opt-out clears copies.
- Failed writes remove stale copies. Track only chat id/root and limit, invalid content or storage reason. Notify on first outstanding failure. Retry only changed chats on edits and storage failures once on flush. Task center retries owned live work with selection and queue order without sending/resuming. Success, consumption, close, clear or opt-out clears failures.
- `agentSession` restores main tabs in saved order within `memoryBudget.restoreConcurrency`. Require matching transcript/id, open root lifetime, references and window budget. Append chats in the background. Select the saved chat when ready only if the user has not switched tabs or panes. Keep newer work. Hold restored queues until explicit action.
- Every window uses `agentSessionClose` and `agentBridge.unsentWork` regardless of recovery. Count chats/drafts/entries without content. Recheck tab, draft and queue identity after prompts even with unchanged counts. Final close immediately drops recovery, draft, queue and pause. Transcript saves may finish during `agentSession.ts` grace.
- Offer continuation only for persisted running noncompact turns missing a final result on the newest page. Confirm and recheck ownership, decisions and permissions. Preserve drafts and paused queues. Without provider session supply bounded visible dialogue once. Never replay tools or approvals.
