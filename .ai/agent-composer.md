---
summary: Input, mentions, questions and plans
scope:
  - .ai/agent-composer.md
  - src/lib/agentCommand*.ts
  - src/lib/agentMentions*.ts
  - src/components/AgentComposer*.tsx
  - src/components/AgentQueue*.tsx
  - src/components/AgentPickers*.tsx
  - src/components/AgentTags*.tsx
  - src-tauri/src/agent/question.rs
  - src-tauri/src/agent/skills.rs
  - src-tauri/src/commands/agent.rs
  - src-tauri/src/commands/fs.rs
  - src/lib/agentContext*.ts
  - src/lib/agentPaste*.ts
  - src/components/AgentInlineText*.tsx
  - src/lib/contextSelection*.ts
  - src/lib/agentReplyContext*.ts
  - src/lib/commands*.ts
  - src/components/AgentAttachments*.tsx
  - src/components/AgentContextDialog*.tsx
  - src/components/AgentContextUsage*.tsx
keywords:
  - composer
  - input
  - mention
  - question
  - planning
  - plan
  - command
  - 输入
  - 输入法
  - 提及
  - 问题
  - 规划
  - 计划
  - 命令
  - paste
  - inline
  - 粘贴
  - 拖入
  - context
  - 上下文
  - queue
  - 队列
---
# Agent input and planning

Subscribe to draft edits inside the composer. Composer/pickers own edits; `agentCommand` builds guidance; the store owns drafts/queues/cards; Rust parses questions and scans skills. Providers: [agent.md](./agent.md); storage: [agent-storage.md](./agent-storage.md).

- Focus only the active chat; terminal focus wins after split restore. Enter sends, Shift+Enter adds a newline and candidates commit first. Keys precede CodeMirror/xterm while preserving WebKit IME confirmation; Escape stops the focused chat and restores focus/caret. Preserve whitespace and prevent duplicate queued sends.
- Open `/`, `$`, `@` pickers at the nearest valid boundary, pause during IME and recheck after composition. Lightweight chat defers file indexing until a valid mention. Reuse candidates within the picker, cancel stale scans and block plain Enter while awaiting results. Mentions use live metadata and `{rel,isDir}` chips. Sending appends messages, marks running and consumes the draft atomically; failure restores only an untouched owning draft. Reply targets live on the draft and clear on send/cancel/Esc.
- For `AGENT_COMMAND_OPTIONS` in `src/lib/agentCommand.ts`, select a preset after picking a command. Edit `draft.commandOption` via its chip. Prefix typed text inside the command tag with the preset prompt. Custom chips add no prompt. Keep other commands free-form. `normalizeAgentDraft` drops mismatches.
- Paste images in order into the cache. Keep image attachments path-only and inline dropped text. Composer thumbnails use existing exact-file grants, release originals after drawing and grow above the input. Removing a thumbnail only detaches its draft item. Full preview can request a grant. History and queues keep file chips.
- External attachments need existing absolute paths. Editor/terminal snapshots append to eligible same-root drafts or open a chat and never send. Reject whole additions instead of truncating; caps live in `src/lib/memoryBudget.ts` and `agent/mod.rs`.
- Open the draft manager on demand from context usage. Only provider snapshots supply used and remaining tokens. `prepareAgentRequest` shares the turn's character gate with preview, including instructions, fresh-session summary, carry and valid quote. Attachment text counts separately in UTF-8 bytes across drafts and queues per window. Show other chats only as an aggregate. The manager never sends or fetches file contents automatically. Opening an image requires an explicit action.
- `agentContextPreview` projects removal before confirmation. Match duplicate snapshots by kind, source, range and content, preserving inline positions and a remaining copy. Remove only selected draft entries and corresponding paste tokens after rechecking draft identity. Leave files, queued turns and history intact. Toolbar and banner compression preserve independent drafts.
- `AgentQueue` keeps user ordering within prompt groups. Reset and restart controls are fixed boundaries for moves and interjections. Copy serializes on demand. Distinguish enqueue, resume and an explicit interruption. Reject oversized draft merges before consuming either input.
- In `store/agent.ts`, pause only automatic dispatch for that chat, including queued controls. Let the current turn finish. A manual send can run one selected prompt while the rest stay paused. Check head identity on resume, recheck gates after paging, restore a failed launch and clear the pause on empty or forget. A queued reset preserves later drafts. Restored queues start paused. The task center reports it independently of the live turn.
- Every writable launch, including FIFO and interjections, waits for a decision on overlapping roots. Queue only on request, probe while waiting and retry without override. Read-only applies to one turn. Parallel consent covers the current writers only. Opening worktrees copies text without sending. Cancel restores the owned draft or a paused queue and preserves newer input. Never restore consent or auto-continue an unstarted turn.
- Model/reasoning keeps its dialog open while switching models. Efforts are the empty default plus ordered `effortOptions`. Empty omits the flag. The default model uses the official catalog capability, a custom endpoint uses its own declared/profile capabilities, and model changes normalize them. Composer, ARIA and settings share provider effort names across locales. Show unknown IDs verbatim and localize the empty default and quota hint. The gradient rail is decorative and follows the native discrete range. Keep keyboard/ARIA, reduced-motion and disabled states. Show the quota hint only for higher effort.
- Local commands never reach providers; `/new` and other transcript/session reset controls reset in place when idle, or queue FIFO behind active work without interrupting it (queued controls cannot interject), `/fork` probes support and `/compact` needs an idle unqueued chat then persists a read-only summary before reset. Fit the latest loaded transcript, separators and summary instructions within the turn limit. Omit duplicate branch carry during compaction and clear it only with the saved summary. Usage popup and banner call `sendMessage` with /compact and no mentions. Disable during runs.
- A turn accepts one complete `<TIDE_QUESTION>` with nonempty header/question, 2–4 labelled options and optional multi-select/custom input. Hide partial markers, restore invalid markers and preserve order. Claim before submit, block duplicates and restore the pending gate without overwriting newer content. Plan cards take precedence: implement-current resumes writable, implement-fresh resets transcript/session and continue-planning stays read-only. Persist action/result/target before launch and restore on failure.
- Send hints explain blockers, pending cards and queue effects, including paused queues. Only enabled ordinary sends show the Enter hint.

- [Voice input](./voice.md) owns recording, upload and draft insertion.
