# Connect an agent to Tide

Open Settings → MCP Server. Choose a free port and enable the server. Check the shared projects and permissions before copying a client configuration. It contains a bearer token. Keep it out of shared files and version control.

Use a local Streamable HTTP client. Choose **Copy config** for a client entry or **Copy all** for the server name, transport, URL, Authorization header and selected configuration. Merge the configuration entry into its MCP configuration, then reconnect. Codex uses TOML. Claude Code, Cursor and VS Code use JSON. For a manual connection use the displayed URL and the Authorization header with Bearer followed by a space and the token. Clients that require stdio or a browser origin cannot connect directly.

The service restarts with Tide if enabled. Share each project again after reopening. When several projects are shared, call `tide_list_workspaces` and pass the exact root to tools. Paths use forward slashes relative to that root. Lines and columns start at one.

Try asking the agent to read your selection, search for references, then open a match. To propose edits, use the version from `tide_read_file` or `tide_get_editor` and supply complete replacement text per path. Open MCP in the status bar to review each file. Applying changes edits the buffer. Normal auto-save settings apply. Direct multi-file edits may partially succeed. Check the returned list before retrying.

Scripts require confirmation. Inspect the command and project code before allowing execution. Scripts run with your account permissions and may expose secrets in output. Drafts require manual sending. Filename filters cannot detect secrets embedded in ordinary source or history.

Disconnect a session to cancel its access. Reset the token to prevent reconnection with old credentials. Copy the updated configuration. Stopping the service leaves launched terminals under your control.
