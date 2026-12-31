---
summary: Settings page structure and persistence
scope:
  - .ai/settings.md
  - src/components/SettingsPage.tsx
  - src/components/SettingsView.tsx
  - src/components/SettingsView.test.tsx
  - src/components/SettingsView.format.test.tsx
  - src/components/SettingsControls.tsx
  - src/components/AgentProvidersSettings.tsx
  - src/lib/settingsSections.ts
  - src/lib/settingsSearch.ts
  - src/store/settings.ts
  - src/store/settings.test.ts
  - src-tauri/src/commands/theme.rs
  - src-tauri/src/commands/file_associations.rs
keywords:
  - settings
  - preferences
  - persistence
  - migration
  - defaults
  - 设置
  - 偏好
  - 持久化
  - 迁移
---
# Settings page and persistence

`SettingsPage` shares layout, search navigation and focus between Settings and [Git settings](./git-ui.md).
`settingsSections` defines app categories. `store/settings.ts` + Rust `commands/theme.rs` own defaults/migration/writes. Transfer: [configuration.md](./configuration.md); themes: [themes.md](./themes.md);
runtime: [runtime.md](./runtime.md).

- Settings reuses `SettingsControls`. General owns favorite visibility/lightweight mode; About owns version/repo/
  updates; Configuration names `settings.json`; Appearance owns theme groups, palette slots and mono fonts; Files &
  Icons writes `iconTheme`. Agent owns the global prompt. [Menu Bar](./menu-bar.md) is a separate macOS-only category in navigation and search. Formatting: [editor.md](./editor.md).
- Windows file associations default off. Read the current user's registration on mount and focus. Only the switch may publish or withdraw Tide's Default apps listing, outside settings sync. Preserve explicit defaults and isolate Tide Dev. Rust owns extensions, command and settings URI.
- `DEFAULT_SETTINGS` and Rust `Settings::default` stay identical. Fresh installs write schema-0 defaults, then
  `settings.json` wins. Migrations append, preserve unknown fields and reject invalid dates. Adding a key updates
  types/defaults, migration, UI and `SHARED_KEYS`; retirement removes defaults and records `RETIRED_KEYS`.
- `settings.json`/`session.json` use `app_config_dir` and the Rust theme lock. Sidebar/drawer widths stay
  window-local; chat storage follows [agent-storage.md](./agent-storage.md). Runtime changes write/broadcast
  immediately; update install waits for saves. Numeric values round at IPC.
- Missing or invalid activity bar preferences hide Structure and show Welcome and Git. Preserve saved booleans.
- Compatibility: migrate theme slots, Git filters and Boolean defaults without revealing hidden refs or losing
  explicit off values. Providers store only `hasApiKey`; browser access defaults off and repairs to off; temporary
  identity stays window-only. Retired commit templates leave state/export while recent messages remain separate.
  `agentCustomPrompt` is empty by default and capped in frontend/Rust; `agentMenuBarProgress` preserves an explicit off
  across schema 33 → 34. Font defaults, independent weight/italic and
  legacy code-font compatibility stay in the settings and font owners.
- Schema 35 adds shared `editorRecovery`, opt-in and independent of auto-save. Disabling clears local checkpoints.
- Schema 36 adds shared `agentTaskAlerts` in Agent settings. Defaults on, preserves explicit off and works
  independently of history visibility and macOS menu-bar progress.
- Schema 37 adds shared `agentRecovery`, off by default. The Agent section controls local recovery and clearing. [Agent storage](./agent-storage.md) owns the copies. Only the preference travels with settings.
- Schema 38 defaults the shared General preference `notificationCenterEnabled` on. Disabling it removes the status action and command, closes and clears notification history and preserves live toasts and task alerts.
- Shared task sounds (schema 39) default off when missing. Preserve a saved preference and hide individual choices while off. Explicit previews work for muted events without editing preferences. Report failed previews.
- Schema 41 splits Plan decisions from input, inheriting the previous input mute once. Preview each sound on local activation. Enabling the master previews completion only when enabled.
- Schema 42 shares `shortcutPreset` (VS Code by default, IntelliJ IDEA optional). Preserve existing overrides on migration. Switching presets clears all overrides atomically after confirmation when any exist. Reset stays on the current preset.
- Build only the selected section outside search and modified filtering. Settings search reads localized Row and Card labels, row hints and categories from SettingsView without mounting inactive content. Query, modified filter, jump and highlight stay local. Arrows select a hit and Enter jumps outside IME composition. Returning restores the query and cursor without editing preferences. Only resettable preferences differing from DEFAULT_SETTINGS appear as modified. Preserve custom records. Reset dependent model and effort with the provider.

- Schema 40 shares [voice settings](./voice.md). Schema 43 defaults voice input off, preserving the prior switch for configured providers and standalone services.

[MCP](./mcp.md) has a separate local control section outside shared preferences.

General exposes [project tools](./editor.md) only for an open project. These per-project opt-ins stay outside shared settings and configuration exports.

Schema 44 shares Git integration and terminal switches. Missing or invalid values preserve enabled defaults. Keep switches in section content only. Align labels and hints left and controls right, including wrapped option rows. Toggling a module preserves subordinate settings. Retain access to disabled sections and keep activity bar visibility independent.
