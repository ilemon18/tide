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

## Ownership

Composer/pickers own edits and selections; `agentCommand` builds guidance; the agent store owns cards, actions
and queue gates. Rust parses questions and scans skills. Providers: [agent.md](./agent.md); persistence:
[agent-storage.md](./agent-storage.md).

## Input

- Only a focused chat supplies `autoFocusKey`. Respect terminal focus even on split restoration.
- Enter/Ctrl+Enter/Cmd+Enter sends, Shift+Enter inserts a line. Candidates commit first. Handle keys in
  CodeMirror's highest-precedence DOM handler so selection flush and WebKit IME filtering run before
  completion/send/delete. Avoid parent capture. Composition, `isComposing`, keyCode 229 and WebKit's
  trailing confirmation Enter also guard custom answers. The next plain Enter submits.
- Preserve whitespace. Repeated Enter cannot duplicate queued messages. Esc stops the focused chat.
  Send and stop restore editor focus and caret. Footer stop (muted sub), send (accent primary) and
  context usage share a 32px circular footprint.
- The composer starts at 90px and grows to min(480px, half-window); larger saved minima are preserved, smaller
  ones normalize up. Height owners: `settings.ts`/`theme.rs`.
- Nearest `/`, `$` or `@` wins. Slash/mention need a boundary. Skills reject a preceding word or `$`.
  Mentions prefer real metadata, reject stale reads and keep `{rel,isDir}` chips.
  Pause pickers during IME and recheck after `compositionend` for either event order.
- Sends atomically append messages, start running and consume the draft before awaits. Failure restores the
  original only if its replacement is untouched and the run still owns the chat. Edits, queues and reset/close
  invalidate recovery.
- Reply targets live on the draft, survive tab switches and queueing, and are cleared by send, cancel or Esc.
  The quote strip jumps back to and briefly highlights its source. A target that left the loaded window is
  dropped with a notice before sending; the provider-facing blockquote is rendered by `agent_send`.
- Attach pasted images by path under `<app cache>/attachments/<project bucket>/` (stable root hash).
  Keep image bytes out of prompts. Inline text from dropped external files. Non-image clipboard files
  stay native. File attachments require existing absolute paths and may be outside the workspace.
- Composer image attachments preview on demand through an exact-file grant and the existing image reader;
  bytes stay in a disposable blob URL and never enter the prompt. The dialog fits large images to the
  viewport without upscaling. Read-only message and queue attachment strips expose no preview action.

## Skill picker

See [agent.md](./agent.md) for scan roots and limits.

## Model and reasoning

- The composer shows one model + reasoning control. Its anchored, non-modal dialog keeps model and
  effort in one place; changing a model leaves the dialog open so the updated reasoning choices are
  immediately available. Provider, endpoint and permissions stay separate controls.
- The discrete slider contains only the empty CLI-default value followed by the exact levels from
  `effortOptions` for the active model or custom endpoint, in their source order. Never interpolate
  levels or infer order from the level ids. With no reported levels, keep the default read-only and
  render no slider.
- Empty effort means omit the CLI flag; it is a real slider stop, not a guessed model default. The
  store's `setChatOptions` remains the single place that normalizes an effort after a model change.
- The dialog handles Escape before the chat's turn-stop shortcut, closes on outside pointer/focus or
  when disabled, and restores focus to its trigger on Escape. Native range semantics provide keyboard
  control and `aria-valuetext`; visual ticks stay hidden from assistive technology.
- `/model` keeps its model-only command picker. Both model pickers share the same option resolution
  and custom-model prompt.

## Questions and plans

- `<TIDE_QUESTION>` allows one marker per turn, nonempty header/question, 2–4 labelled/described options and
  optional multi-select/custom answer. Preserve order, hide partial markers and restore invalid markers with a
  notice. Blank answers block sending once the turn completes.
- A structured question streams header/body first; options, custom input and gate appear only when complete.
  Submission claims the question and awaits follow-up launch; failure restores the pending answer/page gate
  without replacing newer content. Duplicate submits never start a run.
- Successful planning creates `plan-<message>`; questions take precedence. Implement-current resumes writable;
  implement-fresh clears transcript/session and launches in the same tab. Continue-planning is read-only:
  non-empty text resolves the card and starts a planning follow-up; empty text only focuses the composer.
  Persist action/result/target before launch, lock duplicates and restore card/draft on failure.
- Commands: `/new`, `/resume [chat ID]`, `/fork`, `/compact`, `/status`, `/model [ID|default]`,
  `/permissions`, `/plan`, `/goal`, `/review`, `/test`, `/explain`, `/help`. Local commands never reach the
  model. Tag prompt commands and run `/review` read-only. `/new` resets in place, keeping permissions and
  using project defaults when enabled. Bare `/resume` opens history.
- `/fork` clones history after capability probing. Empty model/effort sends no flag. `/compact` requires
  idle/no queue/no pending card, keeps the transcript and persists a read-only summary before resetting
  session/context/usage; failure preserves the session.

## Attachments

- Editor/terminal actions append immutable snapshots to a same-root draft and focus it: visible chats first,
  then other chats by last focus, else a new chat. Explain/refactor append instructions without replacing
  text, tags, skills or permissions.
- Draft/user/request attachments stay optional for v:1. `snapshotAgentDraft` owns queue/interjection copies;
  adding context never sends, and question/plan gates remain authoritative. Attachments render as bounded,
  expandable previews; inline paste blocks show the same localized line count.
- Multi-line and long single-line clipboard text becomes an immutable `pasted-text` attachment at the caret.
  Multiple pastes keep insertion order; removing a block removes its attachment; rejected additions fall back
  to native paste; attachment-only drafts can send the stored original. Converting a block to editable text
  replaces its placeholder with the original body and prunes the attachment, so the result sends as ordinary
  prompt text. The conversion is not undoable because restoring the placeholder would orphan its snapshot.
  Legacy drafts keep the top strip.
- Limits live in `src/lib/memoryBudget.ts` and Rust `agent/mod.rs`: reject whole additions instead of
  truncating. Validate source root, shape, duplicate ids and UTF-8 sizes before changing a draft or sending.

## Change map

Align prompts, Rust parsing and actions. Gate: [checks.md](./checks.md).
