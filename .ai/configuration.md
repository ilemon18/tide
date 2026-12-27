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

`configBackup.ts` owns envelopes/scheduling; `commands/config.rs` owns bounded dialogs, atomic writes and enforcement.
Settings: [settings.md](./settings.md). Automatic controls stay disabled until enabled.

- Export persisted preferences, shortcuts and shell choices, never runtime methods or palettes; sessions, history
  and providers stay separate. Accept plain settings and versioned `tide-config` envelopes; preserve future fields,
  default known invalid fields and append migrations. Import writes `settings.before-import.json` and awaits saves
  first; failed recovery aborts. Unknown methods never hydrate.
- Envelopes include Git Actions and action environment values. Import scripts only on their target OS. Project
  Actions use stable local filesystem identity with portable path aliases, preserving same-path imports and
  same-filesystem renames. Environment values may contain secrets; exported backups must be protected.
- Local/HTTP(S) reads/exports obey `MAX_CONFIG_BYTES`; URLs reject credentials and HTML/array bodies. Export names are
  single contained components; writes use `paths::write_atomic`. Only `IS_PRIMARY_WINDOW` schedules backups.
- Recheck settings/folder before writes, serialize writes, catch up missed intervals and clear timers on teardown.
  Calendar schedules clamp month-end, use UTC dated names and keep one overwrite name. Advance time only after
  success, ignore changed destinations and retry failures with bounded delay; URL sources never enable network sync.


- [Voice input](./voice.md) owns recording, upload and draft insertion.
