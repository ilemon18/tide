---
summary: Input, mentions, questions and plans
scope:
  - .ai/agent-composer.md
  - src/lib/agentCommand*.ts
  - src/lib/agentMentions*.ts
  - src/components/AgentComposer*.tsx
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
---
# Agent input and planning

Composer/pickers own edits; `agentCommand` builds guidance; the store owns drafts/queues/cards; Rust parses questions
and scans skills. Providers: [agent.md](./agent.md); storage: [agent-storage.md](./agent-storage.md).

- Focus only the active chat; terminal focus wins after split restore. Enter sends, Shift+Enter adds a newline and
  candidates commit first. Handle keys before CodeMirror/xterm while preserving WebKit IME confirmation; the next
  plain Enter submits. Escape stops the focused chat and restores focus/caret. Preserve whitespace and prevent
  duplicate queued sends.
- Open `/`, `$`, `@` pickers at the nearest valid boundary, pause during IME and recheck after composition. Mentions
  use live metadata and retain `{rel,isDir}` chips. Sending appends messages, marks running and consumes the draft
  atomically; failure restores only an untouched draft from the owning run. Reply targets live on the draft and clear
  on send, cancel or Esc.
- Pasted images become path-based cache attachments, never prompt bytes; dropped text files inline text. External
  attachments need existing absolute paths and preview through an exact-file grant. Editor/terminal snapshots append
  to an eligible same-root draft or open a chat and never send. Reject whole additions instead of truncating; caps
  live in `src/lib/memoryBudget.ts` and `agent/mod.rs`.
- One model/reasoning control keeps its dialog open while changing models. Effort choices are only the empty CLI
  default plus exact ordered `effortOptions`; empty omits the flag and `setChatOptions` normalizes after model
  changes. Local commands never reach the model; `/new` resets in place, `/fork` probes support, `/compact` needs an
  idle unqueued chat and persists a read-only summary before resetting context.
- A turn accepts one complete `<TIDE_QUESTION>` with nonempty header/question, 2–4 labelled options and optional
  multi-select/custom input. Hide partial markers, restore invalid markers and preserve order. Claim before
  submitting, block duplicates and restore the pending gate without overwriting newer content. Plan cards take
  precedence: implement-current resumes writable, implement-fresh resets transcript/session, continue-planning stays
  read-only. Persist action/result/target before launch and restore on failure.
