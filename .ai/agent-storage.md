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

- Exclude untitled chats with zero messages from history counts, pages and bulk deletion. Keep their transcripts available for tab recovery.
- Warm root caches on idle/intent, revalidate in place, share open transcript reads. Bound hover reads by `agentTranscriptPrefetch`, expire per `AGENT_PREFETCH_CHAT_TTL_MS`. Root removal invalidates history and late prefetch, preserving writes. Stream summary titles. Search latest prompt/reply excluding thinking/tools/attachments. Stable literal search before filters/sort/paging. Only explicit task/message filters load same-root documents, one per lock. Partition pending/archive once with independent filters/pages and unfiltered pending count.
- Task filters stream original messages in order, prioritizing runs, approvals, decisions and latest failure over outstanding cross-turn reviews. Bound rename groups and references in `agent/store/history.rs`. Stop orphans. Show remaining/total files, duration and decision/review target. Message hits win. Only visible panes consume one-shot review intent for latest available snapshot. Older targets navigate normally.
- `changes.reviewedPaths` tracks manual reply acknowledgements independently of undo and `updatedAt`. Count listed unreverted paths only. Skip local notices and trailing read-only `/review` pairs when locating source. Only explicit full-window manual review acknowledges truncated or missing evidence via `changeAcknowledged`. Keep warnings, restore restrictions and unresolved notes. Reconcile filtered history after save, including changes to earlier replies.
- `taskCheckpoints` stores names, source reply IDs and Git object IDs only. Validate on load, bound per `memoryBudget.ts`, clear on reset and never grant restoration across missing history.
- Rename/pin/archive patch headers only, preserving messages and `updatedAt`. Missing `archived` means pending. Update open chat memory/name/save queue, use metadata IPC for closed chats. Block running/pending forks. Forks start unpinned and unarchived, without the source task’s snapshots, review state or pending write decisions.
- Deduplicate restores. Validate root/lifetime/epoch before reusing options/gates. Prefer existing chat, draft/quote-free same-root blank, then chat pane. Show newest message.
- Confirm single deletion, reject running chats and verify ownership under lock. Bulk deletion skips archived, open, running, locally locked and registered-turn chats. Recheck archive under document lock. Clear only returned ids. Optimistic deletion/archive adjusts both totals/offsets, preserves filters and rolls back affected rows only. Keep tabs open.

## Persistence and recovery

- Keep v:1 optional provider attribution, `quote`, `forkedFrom` and one-shot `carryContext` across paging/reopen/clone. `normalizeChat` rejects malformed data. Retain context on retry, clear after first accepted send or `/new`. Preserve sent attachment text/metadata.
- `store.rs` applies `MAX_CHAT_BYTES` to each legacy file, index or isolated message. Larger transcripts publish immutable chat-local batches before atomically replacing the index. Keep the prior generation readable until publication. Page by indexed message sizes, preserve pending gates outside the page and stream filtered history one batch at a time. Forks own independent batches. Reclaim retired batches only after commit or deletion.
- Omit only unchanged messages since last successful same-lifetime checkpoint. Validate required IDs under lock. Null apply requests full loaded snapshot. Failure invalidates baseline. Reuse metadata only for current idle snapshot, preserving messages/page edges.
- Persist before eviction/navigation, flush on hide/unload/update. Lightweight may evict persisted idle chats per store/`memoryBudget.ts`. Protect active, running, queued, drafted, loading and open-tab work.
- Each project window with `agentRecovery` enabled checkpoints via `agentRecoverySync`. Per restored tab store draft, CodeMirror range, queue, pause flag, attachment snapshots and paths in localStorage. Exclude image bytes and settings. Respect memory and `agent/store.rs` caps. Warn on invalid/oversized work. Never truncate queues.
- `agentSessionSelection` prioritizes covered drafts/queues, waiting work, active chat, then layout order. Focus cannot displace unsent work. Show overflow in tasks and promote as space opens. Manual clearing preserves live work and suppresses checkpoints until next edit even outside cap. Opt-out clears copies.
- Failed writes remove stale copies. Track only chat id/root and limit, invalid content or storage reason. Notify on first outstanding failure. Retry only changed chats on edits and storage failures once on flush. Task center retries owned live work with selection and queue order without sending/resuming. Success, consumption, close, clear or opt-out clears failures.
- `agentSession` restores the currently authorized project’s tabs in saved order within `memoryBudget.restoreConcurrency`. Require matching transcript/id, open root lifetime, references and window budget. Append chats in the background. Select the saved chat when ready only if the user has not switched tabs or panes. Keep newer work. Hold restored queues until explicit action.
- Never prune another project’s saved copies on restore. Project handoff detaches observers before teardown, preserves only complete opted-in copies matching the saved chat list, and keeps explicitly cleared work unprotected across windows until edited. Never treat a session path as a grant.
- Every window uses `agentSessionClose` and `agentBridge.unsentWork` regardless of recovery. Count chats/drafts/entries without content. Recheck tab, draft and queue identity after prompts even with unchanged counts. Final close immediately drops recovery, draft, queue and pause. Transcript saves may finish during `agentSession.ts` grace.
- Offer continuation only for persisted running noncompact turns missing a final result on the newest page. Confirm and recheck ownership, decisions and permissions. Preserve drafts and paused queues. Without provider session supply bounded visible dialogue once. Never replay tools or approvals.
