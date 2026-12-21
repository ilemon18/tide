---
summary: Settings page structure and persistence
scope:
  - .ai/settings.md
  - src/components/SettingsView.tsx
  - src/components/SettingsView.test.tsx
  - src/components/SettingsView.format.test.tsx
  - src/components/SettingsControls.tsx
  - src/components/AgentProvidersSettings.tsx
  - src/lib/settingsSections.ts
  - src/store/settings.ts
  - src/store/settings.test.ts
  - src-tauri/src/commands/theme.rs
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

## Ownership

`SettingsView` owns section layout and controls; `settingsSections` owns navigation metadata;
`store/settings.ts` and Rust `commands/theme.rs` own defaults, migration and writes. Configuration transfer:
[configuration.md](./configuration.md); themes: [themes.md](./themes.md); runtime/memory:
[runtime.md](./runtime.md).

## Page structure

`SettingsView` renders cards, rows and steppers from `SettingsControls`; formatting behavior belongs to
[editor.md](./editor.md). General owns favorite-file status-bar visibility and the shared lightweight-mode switch. About shows version, repository and
update controls. Configuration transfer names the persisted `settings.json` file. Appearance consumes
`THEME_GROUPS`, palettes and mono-font options. Files & Icons uses the card-based `IconThemePicker`; choosing a
card writes `iconTheme` immediately and previews sample file types. Agent owns the global custom prompt card.

## Defaults, migration and writes

- `DEFAULT_SETTINGS` and Rust `Settings::default` stay identical. Fresh installs write Rust schema-0 defaults;
  afterward `settings.json` wins. Migrations append and preserve unknown fields.
- Add a setting through types/defaults, migration, UI and `SHARED_KEYS`. Retirement removes defaults and adds a
  `RETIRED_KEYS` entry. Runtime choices write immediately and sync across windows; update install waits for the
  write chain and aborts if it fails.
- `settings.json` and `session.json` use `app_config_dir` and the Rust theme lock. Sidebar/drawer widths stay
  window-local; chat storage follows [agent-storage.md](./agent-storage.md). Numeric settings are rounded to
  native integers at the IPC boundary.
- Schema 21 splits appearance into system/light/dark mode and day/night palette slots; a legacy single `theme`
  migrates into those slots and is retired. Schema 22 adds custom providers with `hasApiKey` only; API keys
  stay in the OS secret store. Schema 25 adds shared Git graph defaults, while selected branch stays local.
- Schema 26 adds `browserEnabled`, default off because remote pages are a network surface; damaged values
  repair to off. Schema 27 adds `favoriteFilesVisible`, default on. Schema 28 starts new installs with inline
  Git blame on; existing users keep their saved `inlineBlame` choice, including off. Schema 29 adds
  `agentCustomPrompt`, default empty; `store/settings.ts` caps it at 8000 characters and `agent/mod.rs`
  repeats the cap at injection.
- Schema 30 adds shared none/local/all states for graph Remote and Tags filters, migrating the prior booleans
  so hidden refs remain hidden and visible refs remain visible. Temporary Git identity stays window memory and
  is cleared when the active project changes.
- Schema 31 retires global custom commit-message templates. Existing `commitMessageTemplates` values are
  discarded from settings state and exports; project recent messages remain in their separate history snapshots.
- Schema 32 adds `dimUnusedImports`, default on for JS/TS, Python, Rust and Java. An explicit off is
  preserved; the display toggle applies immediately.
- Schema 33 adds `symbolRuler`, default on. An explicit off is preserved; the display toggle hides the
  editor's right-edge structure and find ruler immediately.
- Default font sizes are editor 14px, interface 13px and terminal 13px. Font weights and italics are
  independent. Font family occupies its own row; editor/interface keep size, weight, italic and preview order.
  Legacy code-font keys remain compatible.

Git environment settings share controls and stable dialog geometry: [git-extensions.md](./git-extensions.md).

## Change map

Synchronize setting types/defaults, migrations, shared keys and UI. Gate: [checks.md](./checks.md).
