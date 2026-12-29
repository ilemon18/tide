---
summary: Local MCP
scope:
  - .ai/mcp.md
  - docs/mcp.md
  - src-tauri/src/mcp/**
  - src/lib/mcp*.ts
  - src/components/Mcp*.tsx
  - src/store/mcp.ts
keywords:
  - mcp
  - server
  - 服务
  - 授权
---
# MCP

Default off. Keep the switch, permissions and port local. Store the bearer token separately in the OS credential store. Exclude these values from settings exports. Explicit connection copies include the bearer only in authorization headers. Copy secrets through the native clipboard only, keeping them out of DOM fallbacks and notifications. Bind one loopback listener only while enabled. Stop drops sessions, requests and activity. Run only confirmed project scripts in fresh owned terminals.

See [connection guide](../docs/mcp.md). Require both explicit project sharing and live window ownership. Revoke on release. Check permissions at discovery and dispatch, validate relative paths and exclude private names. Keep activity metadata only. Bound HTTP work in server.rs and tools in protocol.rs. Recheck edit versions before applying through the editor. Never auto-send drafts.

Respect [module switches](./settings.md) before Git reads or script confirmation. Reject a launch denied after confirmation without tracking a job.
