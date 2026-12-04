---
summary: Providers, turns, events and reply UI
scope:
  - .ai/agent.md
  - src/store/agent.ts
  - src/store/agent.test.ts
  - src/lib/agentBridge.ts
  - src/lib/agentEvents*.ts
  - src/lib/agentUsage*.ts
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
- Following pauses on upward gestures or scrollbar presses and resumes on send/completion. The tail owns its
  one-second clock; the context ring uses the current snapshot while token rows show native session
  cumulative usage. Zero is valid; invalid is unavailable.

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
