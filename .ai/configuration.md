---
summary: Configuration transfer and scheduled backups
scope:
  - .ai/configuration.md
  - src/components/ConfigSettings*.tsx
  - src/lib/configBackup*.ts
  - src-tauri/src/commands/config.rs
keywords:
  - configuration
  - backup
  - export
  - import
  - 配置
  - 备份
  - 导出
  - 导入
---
# Configuration transfer and backups

`configBackup.ts` owns envelopes and scheduling; `commands/config.rs` owns dialogs, bounded reads and atomic
export/recovery writes. Settings: [settings.md](./settings.md). `ConfigSettings` reuses SettingsControls and
names the persisted `settings.json` beside import/export. Automatic sync is the prerequisite: until its switch
is on, the folder, interval and mode controls stay disabled.

## Compatibility and writes

- Export persisted preferences, shortcuts and shell choices through `exportSettings`, never runtime methods or
  palettes. Sessions, chat history and provider records stay separate.
- Accept plain settings and versioned `tide-config` envelopes. Preserve future fields, schema and envelope
  metadata; known missing/invalid fields use defaults. Migrations only append.
- Import writes `settings.before-import.json` before changing settings, then applies and awaits the save
  chain. A failed recovery write leaves settings untouched. Unknown imported methods never hydrate stores.
- `tide-config` envelopes also carry Tide's user-defined Git Actions (including per-action output settings and
  triggers) and global/project action environment values. Actions scripts import only on their target OS;
  other-platform scripts are skipped. Project Actions use stable local filesystem identities internally and
  path aliases in transfers, preserving same-path import behavior while surviving a project-directory rename.
  Environment values live in Tide-owned stores and may contain secrets, so exported backups must be protected.
- Local/HTTP(S) reads and exports are bounded by `MAX_CONFIG_BYTES`; URLs reject credentials and HTML/array
  bodies. Export names are contained single components. Automatic writes use the chosen folder and
  `paths::write_atomic`.

## Scheduling

- Only `IS_PRIMARY_WINDOW` starts the scheduler. Recheck loaded/enabled/folder settings before writes,
  serialize backups and catch missed intervals on launch; unsubscribe and clear timers on teardown.
- Daily/three-day/weekly use calendar days; monthly clamps to month-end. Dated names use UTC; overwrite uses
  one stable name. Advance the timestamp only after success, and ignore completion after destination changes.
  Failures retry with bounded delay.
- `migrateSettings` rejects backup timestamps outside JavaScript Date's range. Format version, app version and
  settings schema are independent. Future synchronization must retain these ownership and recovery contracts;
  adding a URL source does not authorize background network sync.

Tests: [checks.md](./checks.md).
