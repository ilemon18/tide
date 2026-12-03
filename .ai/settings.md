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

`SettingsView` owns section layout and controls; `settingsSections` owns navigation metadata; `store/settings.ts`
and Rust `commands/theme.rs` own defaults, migration and writes. Configuration transfer stays in
[configuration.md](./configuration.md); themes and fonts: [themes.md](./themes.md); window shell and memory:
[runtime.md](./runtime.md).

## Page structure

- `SettingsView` renders cards, rows and steppers from `SettingsControls`. Formatting sections act on editor
  formatters, but formatting behavior is owned by [editor.md](./editor.md).
- General owns the favorite-files status-bar visibility switch; About shows version, repository and update
  controls, while configuration transfer names the persisted `settings.json` file.
- Appearance controls consume `THEME_GROUPS`/`palettes` and `MONO_FONT_OPTIONS`; the palette and font contracts
  live in [themes.md](./themes.md). Configuration transfer has separate cards in
  [configuration.md](./configuration.md).

## Defaults, migration and writes

- `DEFAULT_SETTINGS` (`store/settings.ts`) and `Settings::default` (`commands/theme.rs`) stay identical.
  Fresh installs migrate/write back Rust schema-0 defaults; then `settings.json` wins. Migrations append and
  preserve unknown fields.
- Add settings in types/defaults, migration, UI and `SHARED_KEYS`; retirement removes both defaults and adds
  `RETIRED_KEYS`. Runtime choices write immediately and sync across windows; Go Live too. Update install waits
  for the settings write chain and aborts if that write fails.
- `settings.json`/`session.json` use `app_config_dir` and the Rust theme lock. Sidebar/drawer widths stay
  window-local; chat storage follows [agent-storage.md](./agent-storage.md). Window geometry and other numeric
  settings are rounded to native integers at the IPC snapshot boundary; Rust also rounds finite legacy floats.
- Schema 21 splits appearance into system/light/dark mode and day/night palette slots. Schema 22 adds shared
  Git preview byte/line limits; schema 23 adds the independent Git interface language (`gitLocale`, English
  by default) ([Git tools](./git-tools.md)); missing or unsupported language values use defaults.
  Editor/UI/terminal weights are independent (100–900 by 100, default 400), italic defaults off and rainbow
  brackets on. `commitMessageLimits.json` owns template/history limits; `SHARED_KEYS` includes templates.
- A legacy single `theme` key migrates to `appearance` + `themeLight` + `themeDark`. A legacy light
  palette fills the day slot and pins `light`, a dark one fills the night slot and pins `dark`, and `system`
  keeps following the OS; `theme` joins `RETIRED_KEYS` and is dropped on both the TS and Rust sides. Palette
  and slot rules: [themes.md](./themes.md).
- Schema 22 adds `customProviders` (endpoints and their models). API keys are NOT settings: they live in the
  OS secret store, so this field carries `hasApiKey` only. Normalization bounds the list and rejects non-http
  URLs. Contract: [agent.md](./agent.md).
- Schema 25 adds shared Git graph defaults: all commits, newest first, remote branches and tags visible. The
  graph toolbar persists subsequent all/current, order, remote and tag choices globally; selected branch stays
  with that project's graph navigation.
- Default font sizes are editor 14px, interface 13px and terminal 13px; saved user sizes remain untouched.
- Schema 26 adds `browserEnabled`, the agent browser window. It defaults off: loading remote pages is a
  network surface, so it stays an explicit choice and a damaged value repairs to off ([browser.md](./browser.md)).
- Schema 27 adds `favoriteFilesVisible`, the status-bar favorite-files entry. It defaults on; hiding the entry
  keeps the shortcut, list and Welcome section available.
- Tests: `settings.test.ts` covers recovery and unknown-field retention; `SettingsView.test.tsx` covers the page.

Font family occupies its own row. Editor and interface sections keep size/weight/italic/preview order;
ligatures belong to editor text only, between italic and preview. Legacy codeFont keys remain compatible.
Git environment settings share controls and stable dialog geometry: [git-extensions.md](./git-extensions.md).

## Change map

Synchronize setting types/defaults, migrations, shared keys and UI. Gate: [checks.md](./checks.md).
