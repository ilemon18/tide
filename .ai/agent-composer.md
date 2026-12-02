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
---
# Agent input and planning

共享状态与数据流见 [agent.md](./agent.md)，本文不重复。

## Ownership

Composer/pickers own edits/selections; `agentCommand` builds guidance; the agent store owns cards, actions and
queue gates. Rust parses questions and scans skills. Provider changes follow [agent.md](./agent.md);
persistence follows [agent-storage.md](./agent-storage.md).

## Input

- Enter/Ctrl+Enter/Cmd+Enter sends; Shift+Enter inserts a line. Candidate Enter commits first. Route composer
  keydown through a highest-precedence CodeMirror DOM handler; never intercept at a parent capture phase, so
  CodeMirror still flushes input/selection state and applies WebKit composition filtering. Composition,
  `isComposing` and keyCode 229 precede completion/send/delete. Sending by key or button and stopping restore
  editor focus and the caret; the drawn caret uses the file editor's accent stroke so it stays visible at 1x.
  Repeated Enter never duplicates queue entries; preserve body whitespace. Esc stops the focused running chat,
  and the stop control advertises that shortcut.
- The composer starts at 90px and grows to min(480px, half-window); larger saved minima are preserved and
  smaller ones normalize up. Height owners: `settings.ts`/`theme.rs`.
- The nearest `/`, `$` or `@` wins; slash/mention need a boundary and skills reject a preceding word or `$`.
  Mentions show eight ranked matches with real metadata winning over inferred ancestors, reject obsolete
  reads and preserve `{rel,isDir}` chips.
- Sends atomically append messages, start running and consume the draft before awaits; failures restore the
  original only if its replacement is untouched and the run still owns the chat. Edits, queues and
  reset/close invalidate recovery.
- Attachments arrive three ways: a selection, a long paste, or a **file**. A pasted image is written to
  Tide's own cache (`write_binary_file`, images only) and attached as `kind: "file"` with an empty body —
  the model opens the absolute path itself, so no image bytes cross the prompt. A dropped path is attached
  in place; a non-image clipboard file stays native.
- Attachments deliberately live **outside** the workspace, under
  `<app cache>/attachments/<project bucket>/`. Writing them into the project meant editing the user's
  repository (a `.tide/` folder plus a line in `.git/info/exclude`), which is not the tool's call to make.
  The bucket is a stable FNV-1a hash of the root, so projects do not mix.
- Retention is 7 days, swept once at startup and after each write: no timer, no watcher. Only names
  matching `<base36 millis>-<6 random>.<image ext>` are deleted, so a hand-placed file survives however old
  it is, and an emptied project bucket is removed with it. A file attachment therefore skips the workspace
  containment check and is validated as an existing absolute path instead.

## Questions and plans

- `<TIDE_QUESTION>` allows one marker per turn, nonempty header/question, 2–4 labelled/described options and
  optional multi-select/custom answer. Preserve order, hide partial markers, and restore invalid markers with
  a notice. Blank answers block sending once the turn completes.
- A structured question streams header/body in order; options, custom input and the gate stay hidden until it
  completes. Answer submission claims the question and awaits the follow-up launch; failure restores the
  pending answer/page gate without replacing newer content and keeps selections for retry. Duplicate submits
  never start a run.
- Successful planning creates `plan-<message>`; questions take precedence. Implement-current resumes
  writable; implement-fresh clears transcript/session and launches in the same tab. Continue-planning is
  read-only: non-empty composer text or card instructions resolve the card and launch a planning
  follow-up, while empty text only focuses the composer. Persist action/result/target before launch, lock
  duplicates and restore the card and draft after failure. Plan options follow Codex copy and order; preserve
  action IDs.
- Commands: `/new`, `/resume [chat ID]`, `/fork`, `/compact`, `/status`, `/model [ID|default]`,
  `/permissions`, `/plan`, `/goal`, `/review`, `/test`, `/explain`, `/help`. Local commands never reach the
  model; prompt commands are wrapped as tags. `/new` resets in place and keeps provider/model/permissions;
  `/resume` without an argument opens history.
- `/fork` clones history after capability probing. Empty model/effort sends no flag. `/compact` requires
  idle/no queue/no pending card, keeps the transcript and persists a read-only summary before resetting
  session/context/usage; failure preserves the session.

## Attachments

- Editor/terminal actions append immutable snapshots to a same-root draft and focus it: visible chats first,
  then other chats by last focus, else a new chat. Explain/refactor append instructions without replacing
  text, tags, skills or permissions.
- Draft/user/request attachments are optional for v:1. `snapshotAgentDraft` owns queue/interjection copies;
  adding context never sends, and question/plan gates stay authoritative. `AgentAttachments` renders remaining
  context snapshots as bounded expandable previews; `AgentInlineText` renders inline paste blocks in user
  bubbles and queued cards with the same line-count label.
- Multi-line and long single-line clipboard text becomes an immutable `pasted-text` attachment represented
  by an atomic inline block at the caret; the block shows only a localized line count. Multiple pastes keep
  insertion order, removing a block removes its attachment, rejected additions fall back to native paste,
  and attachment-only drafts can send/queue the stored original. Legacy drafts without inline placeholders
  keep the top attachment strip.
- Limits live in `src/lib/memoryBudget.ts` and Rust `agent/mod.rs`: reject entire additions rather than
  truncating. Validate source root, shape, duplicate ids and UTF-8 sizes before changing a draft or sending.

## Change map

Align prompts, Rust parsing and actions; tests cover IME, streaming, recovery and plans.
Gate: [checks.md](./checks.md).
