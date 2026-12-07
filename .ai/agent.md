---
summary: Providers, turns, events and reply UI
scope:
  - .ai/agent.md
  - src/store/agent.ts
  - src/store/agent.test.ts
  - src/lib/agentBridge.ts
  - src/lib/agentEvents*.ts
  - src/lib/agentUsage*.ts
  - src/lib/agentCompact*.ts
  - src/lib/agentContextLimit*.ts
  - src/lib/agentDuration.ts
  - src/lib/agentLinks*.ts
  - src/components/ChatPaneHost*.tsx
  - src/components/AgentChat*.tsx
  - src/components/AgentMessage*.tsx
  - src/components/AgentMarkdown*.tsx
  - src/components/AgentStreamText*.tsx
  - src/components/AgentTurnStatus*.tsx
  - src/components/AgentSpinner*.tsx
  - src/components/AgentTabStatus*.tsx
  - src/components/AgentProviderIcon*.tsx
  - src/components/AgentContextUsage*.tsx
  - src/components/AgentTurnChanges*.tsx
  - src/components/ContextMenu.tsx
  - src-tauri/src/commands/agent.rs
  - src-tauri/src/agent/mod.rs
  - src-tauri/src/agent/providers.rs
  - src-tauri/src/agent_providers.rs
  - src-tauri/src/commands/secrets.rs
  - src-tauri/src/commands/agent_probe.rs
  - src/lib/customProviders.ts
  - src/lib/customProviders.test.ts
  - src-tauri/src/agent/claude.rs
  - src-tauri/src/agent/codex.rs
  - src-tauri/src/agent/catalog.rs
  - src-tauri/src/agent/transport.rs
keywords:
  - agent
  - provider
  - turn
  - stream
  - permission
  - usage
  - 代理
  - 协议
  - 权限
  - 流式
  - 用量
  - 供应商
  - endpoint
---
# Agent execution and replies

## Ownership

CLIs own auth/models/tools; Rust owns processes; the agent store owns queues/UI. New chats refresh the model
catalog in the background; empty/failed probes never clear the saved model. Input:
[agent-composer.md](./agent-composer.md); history: [agent-storage.md](./agent-storage.md).

store/agent.ts 同时承载 turns、history、composer 状态，改动前按小节判断。

## Custom providers

- A saved provider is an endpoint, not a new protocol: `cli` names the binary that still speaks to it.
  Rust re-resolves the entry from settings and the key from the secret store, so a request only carries
  `customProviderId` — it can never inject its own URL or token.
- A model carries optional limits, edited per model in a dialog: `contextWindow` and (Claude only)
  `maxOutputTokens`. Both CLIs under-report a model outside their catalog — Codex falls back to 258400
  and Claude Code clamps to 200k — so the ring warned at 87% of a limit the relay never had and
  compaction ran too early. How each one is delivered, because they differ sharply:
  - Codex: **not** `-c model_context_window`. That flag only reaches models in Codex's catalog: probing an
    out-of-catalog slug returned 258400 for every value tried, while the same flag moved a catalog model
    from 828400 to 285000. The only override for an unknown model is `model_catalog_json`, a file Codex
    parses instead of its built-in list (verified: 1000000 → reported 950000). `agent/catalog.rs` derives
    the entry from the CLI's own `codex debug models` output and only rewrites slug, display name and
    window — a hand-written entry needs ~12 version-specific fields and one missing field aborts startup.
    That file **replaces** the catalog, so the built-in entries are kept and only the built-in models not
    in it fall back (verified 828400 stays correct only when preserved). It lives in Tide's cache, never
    `~/.codex`; every failure path (no window, unreadable catalog, write error) degrades to no override.
  - Claude Code: no exact flag. It derives the budget from the model name and clamps anything unknown to
    200k; its `[1m]` tag is the only way past it, and the CLI strips the suffix before calling the API.
    So a configured window of a million or more tags the model and anything smaller cannot be expressed.
    `claude::launch` owns that tag because it owns `--model`.
  - Claude Code honours `CLAUDE_CODE_MAX_OUTPUT_TOKENS` and forwards it as the request's `max_tokens`
    (verified 32000 → 64000 in the outbound body). Codex has no reply-ceiling setting at all — its
    `tool_output_token_limit` caps tool output — so the field is Claude-only.
  - Out-of-range values are dropped, not clamped: a window larger than the model has makes the CLI skip
    its own compaction and die mid-turn. Rust re-resolves the window from saved settings for the same
    reason it re-resolves the URL and key, so a request cannot describe its own model (`skip_deserializing`).
  - Codex 0.172 **refuses to start** on `wire_api = "chat"` ("no longer supported", verified). Injection
    always sends `responses`, and the settings row states that fact instead of offering a choice that
    cannot work, so a provider saved while `chat` was offered still runs.
- Claude receives `ANTHROPIC_BASE_URL` plus `ANTHROPIC_AUTH_TOKEN`/`ANTHROPIC_API_KEY`. Codex receives
  `-c model_provider="tide_<id>"` overrides plus `OPENAI_API_KEY`; never write the user's
  `~/.codex/config.toml`. An empty key leaves the CLI on its own login.
- Keys live in the OS secret store (`commands/secrets.rs`: `security` on macOS, `secret-tool` on Linux;
  Windows has none and refuses). `settings.json` carries only `hasApiKey`, so export, backups and the
  `settings:changed` broadcast cannot leak a secret. Deleting a provider deletes its key.
- A provider's models replace the CLI catalog in the pickers, and `knownModelIds` keeps the stale-model
  repair from rewriting a hand-typed id back to the first built-in. Switching CLI clears the endpoint, and
  switching endpoint clears the resumed session.
- A model carries its own `enabled` flag: `false` keeps the entry saved but hides it from the pickers
  (`enabledCustomModels`), so trying a model does not require deleting it.
- `agent_providers::base_for_cli` is the single owner of the base-URL rule: Claude Code appends `/v1` itself,
  so a saved `https://host/v1` became `/v1/v1/messages` (a 404 that looked like a missing model), while Codex
  keeps the versioned base. Both `injection` and the probe call it, so a green test cannot hide a broken turn.
- A third-party Claude endpoint also gets `CLAUDE_CODE_ATTRIBUTION_HEADER=0` from `injection`. Claude Code
  prepends an `x-anthropic-billing-header` system block whose `cch=` hash changes every request; Anthropic's
  own cache ignores that block, but a relay that flattens system blocks into one OpenAI system message
  (DeepSeek and most OpenAI-compatible proxies) loses the shared prefix and reports 0% cache hits. First-party
  `anthropic.com`/`claude.ai` bases keep the header.
- `agent_provider_test` (`commands/agent_probe.rs`) sends one minimal request per protocol so the page can
  separate a bad URL from a bad key or model. Tests require https, read the provider and key from persisted
  state only, and never run a turn. A row test names its model; the provider-level test uses the first
  enabled one.
- Limits (`PROVIDER_LIMITS` / `agent_providers.rs`) bound providers, models and field lengths; base URLs
  must be absolute http(s). Details and copy: [settings.md](./settings.md).

## Turns and events

- `agent_send` authorizes the root and launches with the prompt on stdin. Rust owns four-turn concurrency, one
  turn per chat and process-group cleanup; reap before Done and release only the matching run. EOF/error never
  means success. Codex uses app-server initialize/thread/turn; Claude uses stream-json with stdio approvals.
  `transport.rs` keeps stdin writable; native schemas govern.
- A turn that fails because the prompt no longer fits is not retryable: resending resumes the same
  oversized session with the same oversized prompt. `agentContextLimit` recognises the failure (structured
  `contextWindowExceeded` plus the wordings relays, Claude Code and Anthropic emit) and the chat records
  `contextExhausted`, so the reply can offer the one way out instead of leaving a chat that silently cannot
  talk. Nothing is detected by guessing at a percentage: a rate limit or auth error must not trigger it.
- A measured full window (`isContextFull`) shows the same banner *before* anything breaks. This is the
  commoner state: the reply arrives, usage reads 333k of a 200k window, and only the *next* send would die.
  It needs a real token count and a real window — an unknown window is never assumed full.
- Compacting is exempt from the pending-question/plan gate whenever the context is full (recorded failure
  or measured), because that gate itself becomes a deadlock: a question can only be answered by starting a
  turn, and that turn fails on the same prompt. With room left the gate stands, so a question is not thrown
  away to compact for nothing.
- `/compact` therefore never resumes the exhausted session (`sessionAction: 'new'`): `agentCompact` builds
  the summary request from a bounded tail of Tide's own transcript, newest first, dropping tool output and
  path-only attachments. Request size is Tide's decision, so compacting works *because* the context is full —
  resuming was the deadlock, as the command meant to rescue the chat failed on the same prompt. A pending
  question or plan does not block compacting while exhausted: answering it needs a turn that would fail too.
- Run ID/sequence reject stale events. `agentEvents` batches text/thinking/tools, flushes before
  structure/end, replaces snapshots and deduplicates Claude blocks. Caps preserve Unicode and mark truncation.
  The pane renders those batches directly — one Markdown parse per batch, no per-frame typewriter — and
  unchanged text is memoized, because a 24ms replay re-parsed the growing reply dozens of times a second.
- Running sends enter a FIFO queue; success drains without erasing newer drafts and failure keeps
  session/queue. Completed questions and unresolved plans block sends; incomplete/failed streams do not.
  Queued cards interject: wait for the old launch, cancel, wait for Done, then launch; Edit appends to the
  composer. A running chat cannot close through any path; teardown may force-clean.

## Permissions

- Persist `permissionMode=read-only/workspace-write/full-access`; legacy missing stays writable. Explicit
  choices update defaults and new chats inherit. Restore/hydration/provider fallback never overwrite
  preferences; plan/question/compact/execution choices never become defaults. Plan/question follow-ups force
  read-only and runs lock model/effort/permissions.
- Mapping: Codex read-only/never, workspace-write/on-request, danger-full-access/never; Claude plan,
  acceptEdits, bypassPermissions. Native restrictions still apply; Claude modes are not OS sandboxes.
  Allow-once/deny cards validate window/run/request ownership and single use, persist before responding and
  last one turn.

## Replies and usage

- Tab failures override completion. Replies use GFM/code-copy, reject HTML/remote images and accept only
  contained owning-root file links (`:line:col`/`#LlineCcol`). Entries respect `agentEnabled`; items keep
  source order and expansion. Output folds show the provider; user bubbles show `agent.you`; copies omit
  speaker labels.
- `ChatPaneHost` lazy-loads AgentChat only when the Agent feature is enabled and that chat tab is active.
  Switching to another chat or file unmounts the pane to release transcript/rendering memory; messages,
  drafts, queues and running turns remain owned by the store/event bridge and restore when reopened.
- Following pauses on upward gestures or scrollbar presses and resumes on send/completion. While following
  the scroller disables native scroll anchoring and the tail reply stays fully rendered, so completion folds
  and idle measurements cannot move the end; settling spans several frames and the jump control follows the
  measured gap, not only intent. The tail owns its one-second clock; the context ring uses the current
  snapshot while token rows show native session cumulative usage. Zero is valid; invalid is unavailable.
- A streamed event replaces only the item object it touches, so item rows are memoized on that identity and
  the tool/output index is built once per message. Copy text is serialized on click (`CopyButton.getText`),
  never per render. Eviction sizes are memoized per record and per item, so a long turn neither re-diffs the
  transcript per token nor re-serializes it on every event.
- Consecutive reasoning/tool/output rows fold into one activity block (`groupActivity`); a run under four
  rows stays inline. A running block mounts only its newest row (plus the tool before a `tool-output` row);
  the full list is user-expanded, so tool boundaries do not expand and collapse the whole run. Folded content
  is not mounted, so a 400-row turn renders dozens of nodes instead of thousands. Text, questions, plans,
  errors and notices never fold: they are what the turn said. The tail shows `agent.working.silent` after
  20s without any event (a slow model emits nothing) and a pending approval still outranks it.

## Turn changes and undo

- Write-capable turns snapshot before spawn and after reaping; `turnChanges` precedes `done`, so the summary
  joins the message and a queued turn cannot leak writes. Every `done` requests one coalesced repository
  reconciliation with an explicit revision touch, including a non-repository root that may have run `git init`;
  Source Control, branches, Graph and ahead/behind counts include the turn's writes.
- The card shows per-file status, nonzero numstat counts and spaced rows (200-row cap; truncation disables
  undo), opens the unstaged diff and offers undo only on the latest message. The confirmation compares the
  stored turn HEAD with the current status HEAD, so an external commit/amend still shows the commit warning.
  Undo restores listed rows through the Git store, never rewrites commits or touches unlisted paths; a pruned
  baseline fails with `git.turnSnapshotMissing`. Mechanics: [git.md](./git.md).

## Snapshot transport

- `AgentTurnRequest` carries attachments; `agent/mod.rs` validates them before provider setup, authorizes
  roots/paths and serializes metadata/text as quoted JSON. Limits live in `agent/mod.rs` and mirror
  `src/lib/memoryBudget.ts`; old callers may omit attachments. A page snapshot from the agent browser
  window arrives through the same attachment path ([browser.md](./browser.md)).

## Change map

Coordinate Rust emitters, reducers and IPC types; keep schemas and cleanup. Gate: [checks.md](./checks.md).
