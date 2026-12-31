use std::fs;
use std::path::{Path, PathBuf};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::error::{AppError, AppResult};
use crate::paths;
use crate::state::AppState;
use sha2::{Digest, Sha256};

/// Read-modify-write lock for session.json: windows may open projects / drop recents together.
static SESSION_LOCK: Mutex<()> = Mutex::new(());

/// Write lock for settings.json: when several windows (or concurrent saves in one window) flush,
/// the later write must fully overwrite the earlier one instead of clobbering its temp file.
static SETTINGS_LOCK: Mutex<()> = Mutex::new(());

/// Temp file counter: concurrent writes in one process each use their own temp file (see paths::write_atomic).

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    #[serde(deserialize_with = "deserialize_u32_rounded")]
    pub schema_version: u32,
    #[serde(deserialize_with = "deserialize_shortcut_preset")]
    pub shortcut_preset: String,
    /// Per-command key overrides; an empty array explicitly removes the default.
    #[serde(deserialize_with = "deserialize_shortcut_overrides")]
    pub shortcut_overrides: serde_json::Map<String, serde_json::Value>,
    /// UI language (en / zh-CN / ja / es): native text such as the Dock menu follows it.
    pub locale: String,
    /// Appearance mode: system (follow the OS) | light | dark
    pub appearance: String,
    /// Day palette id, painted while the light side is active
    pub theme_light: String,
    /// Night palette id, painted while the dark side is active
    pub theme_dark: String,
    /// Git interface language, independent of the application language; defaults to English.
    #[serde(default = "default_git_locale", deserialize_with = "deserialize_git_locale")]
    pub git_locale: String,
    /// File icon set: material | minimal | vscode | catppuccin | devicon | fluent | none
    pub icon_theme: String,
    /// Code font id, owned by src/lib/fonts.ts.
    pub font_family: String,
    #[serde(deserialize_with = "deserialize_font_weight")]
    pub font_weight: u32,
    #[serde(deserialize_with = "deserialize_default_off")]
    pub font_italic: bool,
    #[serde(deserialize_with = "deserialize_font_weight")]
    pub ui_font_weight: u32,
    #[serde(deserialize_with = "deserialize_default_off")]
    pub ui_font_italic: bool,
    /// UI font size
    #[serde(deserialize_with = "deserialize_u32_rounded")]
    pub ui_font_size: u32,
    #[serde(deserialize_with = "deserialize_u32_rounded")]
    pub font_size: u32,
    #[serde(
        default = "default_git_preview_bytes",
        deserialize_with = "deserialize_git_preview_bytes"
    )]
    pub git_diff_preview_bytes: u32,
    #[serde(
        default = "default_git_preview_lines",
        deserialize_with = "deserialize_git_preview_lines"
    )]
    pub git_diff_preview_lines: u32,
    /// Shared Git graph filter preferences; branch selection remains project-local.
    #[serde(deserialize_with = "deserialize_git_graph_scope")]
    pub git_graph_scope: String,
    #[serde(deserialize_with = "deserialize_graph_ascending")]
    pub git_graph_ascending: bool,
    #[serde(default = "default_true", deserialize_with = "deserialize_visibility")]
    pub git_graph_remote: bool,
    #[serde(default = "default_true", deserialize_with = "deserialize_visibility")]
    pub git_graph_tags: bool,
    #[serde(deserialize_with = "deserialize_u32_rounded")]
    pub terminal_font_size: u32,
    #[serde(deserialize_with = "deserialize_font_weight")]
    pub terminal_font_weight: u32,
    #[serde(deserialize_with = "deserialize_default_off")]
    pub terminal_font_italic: bool,
    /// Terminal scrollback lines
    #[serde(deserialize_with = "deserialize_u32_rounded")]
    pub terminal_scrollback: u32,
    /// Terminal shell: empty = pick per platform (macOS / Linux use $SHELL,
    /// Windows tries pwsh / powershell / cmd in order). Windows users can set a Git Bash or WSL path.
    pub terminal_shell: String,
    #[serde(deserialize_with = "deserialize_u32_rounded")]
    pub tab_size: u32,
    pub auto_save: bool,
    #[serde(deserialize_with = "deserialize_default_off")]
    pub editor_recovery: bool,
    pub word_wrap: bool,
    /// Strip trailing whitespace / ensure a final newline on save
    pub trim_trailing_whitespace: bool,
    pub insert_final_newline: bool,
    /// Editor indent guides
    pub indent_guides: bool,
    /// Draw symbol and find ticks on the editor's right edge; on by default
    #[serde(default = "default_true", deserialize_with = "deserialize_visibility")]
    pub symbol_ruler: bool,
    #[serde(deserialize_with = "deserialize_visibility")]
    pub rainbow_brackets: bool,
    /// Dim imported names that are never used; on by default
    #[serde(default = "default_true", deserialize_with = "deserialize_visibility")]
    pub dim_unused_imports: bool,
    /// Draw == / => and similar pairs as one ligature glyph (off by default)
    pub ligatures: bool,
    /// When to format: off | manual | onSave
    pub format_mode: String,
    /// Formatter: auto (picked by extension) | prettier | rustfmt | gofmt | black
    pub format_tool: String,
    pub show_hidden: bool,
    /// Folders holding no files (just one subfolder each) draw as a single row; on by default
    pub compact_folders: bool,
    /// GitLens-style current-line blame; on by default (saved configs keep their choice)
    pub inline_blame: bool,
    /// Terminal WebGL renderer (uses more VRAM, off by default)
    pub terminal_webgl: bool,
    /// Lightweight mode: smaller caches, fewer background jobs (off by default)
    pub lightweight_mode: bool,
    /// Download application updates in the background, but always ask before installing
    pub auto_update: bool,
    pub config_backup_enabled: bool,
    pub config_backup_folder: String,
    pub config_backup_interval: String,
    pub config_backup_mode: String,
    pub config_backup_last_at: u64,
    #[serde(default = "default_true", deserialize_with = "deserialize_visibility")]
    pub git_enabled: bool,
    #[serde(default = "default_true", deserialize_with = "deserialize_visibility")]
    pub terminal_enabled: bool,
    /// Built-in agent service: title-bar entry, explorer double-click entry, chat tabs
    pub agent_enabled: bool,
    /// Show Go Live in the status bar and allow local HTML previews
    #[serde(default = "default_true", deserialize_with = "deserialize_visibility")]
    pub go_live_enabled: bool,
    /// Show the lazily loaded project agent history list
    pub agent_history_enabled: bool,
    #[serde(default = "default_true", deserialize_with = "deserialize_visibility")]
    pub notification_center_enabled: bool,
    /// Notify the owning window when a background task needs attention or finishes.
    #[serde(default = "default_true", deserialize_with = "deserialize_visibility")]
    pub agent_task_alerts: bool,
    #[serde(default, deserialize_with = "crate::voice::provider::deserialize")]
    pub agent_voice: crate::voice::provider::Voice,
    #[serde(default, deserialize_with = "deserialize_default_off")]
    pub agent_task_sounds: bool,
    #[serde(default = "default_true", deserialize_with = "deserialize_visibility")]
    pub agent_completed_sound: bool,
    #[serde(default = "default_true", deserialize_with = "deserialize_visibility")]
    pub agent_waiting_sound: bool,
    #[serde(default = "default_true", deserialize_with = "deserialize_visibility")]
    pub agent_plan_sound: bool,
    #[serde(default = "default_true", deserialize_with = "deserialize_visibility")]
    pub agent_failed_sound: bool,
    /// Save unsent drafts and queues in the primary webview only with user consent.
    #[serde(default, deserialize_with = "deserialize_default_off")]
    pub agent_recovery: bool,
    /// Show agent turn progress and recent tasks in the macOS menu bar
    #[serde(default = "default_true", deserialize_with = "deserialize_visibility")]
    pub agent_menu_bar_progress: bool,
    /// List open project windows in the macOS menu bar popup
    #[serde(default = "default_true", deserialize_with = "deserialize_visibility")]
    pub agent_menu_bar_windows: bool,
    /// List recently opened files in the macOS menu bar popup
    #[serde(default = "default_true", deserialize_with = "deserialize_visibility")]
    pub agent_menu_bar_recent_files: bool,
    /// Extra user-authored instructions/context appended to every agent turn; empty = none
    pub agent_custom_prompt: String,
    /// Activity bar icons that can be hidden; Explorer and Search always stay visible
    #[serde(default = "default_true", deserialize_with = "deserialize_visibility")]
    pub activity_bar_welcome_visible: bool,
    #[serde(default = "default_true", deserialize_with = "deserialize_visibility")]
    pub activity_bar_git_visible: bool,
    #[serde(default, deserialize_with = "deserialize_default_off")]
    pub activity_bar_structure_visible: bool,
    /// Show the favorite-files entry in the status bar; on by default
    #[serde(default = "default_true", deserialize_with = "deserialize_visibility")]
    pub favorite_files_visible: bool,
    /// Last chosen provider / model / effort: new chats start here (empty = auto / CLI default)
    pub agent_default_provider: String,
    pub agent_default_model: String,
    pub agent_default_effort: String,
    /// Last explicit permission choice; invalid values must not reset the rest of the config.
    #[serde(deserialize_with = "deserialize_agent_permission_mode")]
    pub agent_default_permission_mode: String,
    /// Saved endpoints and their models. Keys are NOT here: they live in the OS keychain, so this
    /// list only records `hasApiKey`. Mirrors CustomProvider in src/lib/customProviders.ts.
    #[serde(deserialize_with = "deserialize_custom_providers")]
    pub custom_providers: Vec<CustomProvider>,
    /// Manual minimum height of the agent composer textarea; long drafts may grow taller
    #[serde(deserialize_with = "deserialize_u32_rounded")]
    pub agent_composer_height: u32,
    /// Agent browser window: loads remote pages so the user's own login can be read into a chat
    pub browser_enabled: bool,
    #[serde(deserialize_with = "deserialize_u32_rounded")]
    pub sidebar_width: u32,
    #[serde(deserialize_with = "deserialize_u32_rounded")]
    pub panel_height: u32,
    pub sidebar_visible: bool,
    pub panel_visible: bool,
    /// Keep fields this version does not know and write them back on the next save.
    /// Without it, config saved by a newer version is "reset" once an older version opens it.
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

fn default_true() -> bool {
    true
}

/// Browser/DOM measurements can arrive as fractional pixels on scaled displays. Accept finite JSON numbers at
/// the IPC boundary and round them to the unsigned integer type used by the rest of the settings DTO.
fn deserialize_u32_rounded<'de, D>(deserializer: D) -> Result<u32, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    let number = value
        .as_f64()
        .filter(|number| number.is_finite())
        .ok_or_else(|| serde::de::Error::custom("expected a finite number"))?;
    Ok(number.round().clamp(0.0, u32::MAX as f64) as u32)
}

/// Visibility switches are on by default. Treat missing values through `default_true` and malformed values
/// through this fallback so an old or damaged config never hides icons the user did not hide.
fn deserialize_visibility<'de, D>(deserializer: D) -> Result<bool, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(value.as_bool().unwrap_or(true))
}

fn default_git_preview_bytes() -> u32 {
    super::git::preview_defaults().defaults.bytes as u32
}
fn default_git_preview_lines() -> u32 {
    super::git::preview_defaults().defaults.lines as u32
}
fn deserialize_git_graph_scope<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<String, D::Error> {
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(match value.as_str() {
        Some("current") => "current".into(),
        _ => "all".into(),
    })
}
fn deserialize_graph_ascending<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<bool, D::Error> {
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(value.as_bool().unwrap_or(false))
}
fn deserialize_git_preview_bytes<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<u32, D::Error> {
    let value = serde_json::Value::deserialize(deserializer)?;
    let limits = &super::git::preview_defaults().bytes;
    Ok(value
        .as_u64()
        .map(|value| value.clamp(limits.min as u64, limits.max as u64) as u32)
        .unwrap_or_else(default_git_preview_bytes))
}
fn deserialize_git_preview_lines<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<u32, D::Error> {
    let value = serde_json::Value::deserialize(deserializer)?;
    let limits = &super::git::preview_defaults().lines;
    Ok(value
        .as_u64()
        .map(|value| value.clamp(limits.min as u64, limits.max as u64) as u32)
        .unwrap_or_else(default_git_preview_lines))
}
fn deserialize_font_weight<'de, D>(deserializer: D) -> Result<u32, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(value
        .as_u64()
        .filter(|weight| (100..=900).contains(weight) && weight % 100 == 0)
        .map(|weight| weight as u32)
        .unwrap_or(400))
}

fn default_git_locale() -> String {
    "en".into()
}

fn deserialize_git_locale<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(match value.as_str() {
        Some(locale @ ("en" | "zh-CN" | "ru" | "fr")) => locale.to_owned(),
        _ => default_git_locale(),
    })
}

fn deserialize_default_off<'de, D>(deserializer: D) -> Result<bool, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(value.as_bool().unwrap_or(false))
}

fn deserialize_shortcut_preset<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(if value.as_str() == Some("idea") { "idea" } else { "vscode" }.into())
}

fn deserialize_shortcut_overrides<'de, D>(
    deserializer: D,
) -> Result<serde_json::Map<String, serde_json::Value>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(value
        .as_object()
        .map(|map| {
            map.iter()
                .filter_map(|(id, value)| {
                    let values = value.as_array()?;
                    let valid: Vec<_> = values
                        .iter()
                        .filter(|value| value.is_string())
                        .cloned()
                        .collect();
                    if !values.is_empty() && valid.is_empty() {
                        return None;
                    }
                    Some((id.clone(), serde_json::Value::Array(valid)))
                })
                .collect()
        })
        .unwrap_or_default())
}

fn deserialize_agent_permission_mode<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(match value.as_str() {
        Some(mode @ ("read-only" | "workspace-write" | "full-access")) => mode,
        _ => "workspace-write",
    }
    .to_owned())
}

/// A saved endpoint and its model ids. The API key is not part of the config: it lives in the OS
/// keychain and is looked up only when a turn spawns.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CustomProvider {
    pub id: String,
    pub name: String,
    /// Which CLI it drives: `claude` | `codex`
    pub cli: String,
    pub enabled: bool,
    /// Empty = the CLI's own default endpoint
    pub base_url: String,
    /// Whether a key is stored in the keychain; never the key itself
    pub has_api_key: bool,
    /// Codex only: `responses` | `chat` | `messages`
    pub wire_api: String,
    pub models: Vec<CustomModel>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CustomModel {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub efforts: Option<Vec<String>>,
    /// Tokens this model accepts. Codex knows only its own catalog and falls back to a small default
    /// window for a model served by a custom endpoint, so this becomes `-c model_context_window` and
    /// keeps Codex's own compaction in step with the relay's real limit.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context_window: Option<u64>,
    /// Reply token ceiling. Claude Code forwards `CLAUDE_CODE_MAX_OUTPUT_TOKENS`; Codex has no
    /// equivalent setting, so this is Claude-only.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_output_tokens: Option<u64>,
    /// Absent or true keeps the model selectable; only an explicit false hides it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
}

fn deserialize_custom_providers<'de, D>(deserializer: D) -> Result<Vec<CustomProvider>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(crate::agent_providers::normalize(value))
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            schema_version: 0,
            shortcut_preset: "vscode".into(),
            shortcut_overrides: serde_json::Map::new(),
            locale: "en".into(),
            appearance: "system".into(),
            theme_light: "tide".into(),
            theme_dark: "dark-modern".into(),
            git_locale: "en".into(),
            icon_theme: "material".into(),
            font_family: "jetbrains".into(),
            font_weight: 400,
            font_italic: false,
            ui_font_weight: 400,
            ui_font_italic: false,
            ui_font_size: 13,
            font_size: 14,
            git_diff_preview_bytes: default_git_preview_bytes(),
            git_diff_preview_lines: default_git_preview_lines(),
            git_graph_scope: "all".into(),
            git_graph_ascending: false,
            git_graph_remote: true,
            git_graph_tags: true,
            terminal_font_size: 13,
            terminal_font_weight: 400,
            terminal_font_italic: false,
            terminal_scrollback: 2000,
            terminal_shell: String::new(),
            tab_size: 2,
            auto_save: false,
            editor_recovery: false,
            word_wrap: false,
            trim_trailing_whitespace: false,
            insert_final_newline: false,
            indent_guides: true,
            symbol_ruler: true,
            rainbow_brackets: true,
            dim_unused_imports: true,
            ligatures: false,
            format_mode: "off".into(),
            format_tool: "auto".into(),
            show_hidden: true,
            compact_folders: true,
            inline_blame: true,
            terminal_webgl: false,
            lightweight_mode: false,
            auto_update: false,
            config_backup_enabled: false,
            config_backup_folder: String::new(),
            config_backup_interval: "daily".into(),
            config_backup_mode: "dated".into(),
            config_backup_last_at: 0,
            git_enabled: true,
            terminal_enabled: true,
            agent_enabled: true,
            go_live_enabled: true,
            agent_history_enabled: true,
            notification_center_enabled: true,
            agent_task_alerts: true,
            agent_voice: Default::default(),
            agent_task_sounds: false,
            agent_completed_sound: true,
            agent_waiting_sound: true,
            agent_plan_sound: true,
            agent_failed_sound: true,
            agent_recovery: false,
            agent_menu_bar_progress: true,
            agent_menu_bar_windows: true,
            agent_menu_bar_recent_files: true,
            agent_custom_prompt: String::new(),
            activity_bar_welcome_visible: true,
            activity_bar_git_visible: true,
            activity_bar_structure_visible: false,
            favorite_files_visible: true,
            agent_default_provider: String::new(),
            agent_default_model: String::new(),
            agent_default_effort: String::new(),
            agent_default_permission_mode: "workspace-write".into(),
            custom_providers: Vec::new(),
            agent_composer_height: 90,
            browser_enabled: false,
            sidebar_width: 220,
            panel_height: 240,
            sidebar_visible: true,
            panel_visible: false,
            extra: serde_json::Map::new(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RecentWorkspace {
    pub path: String,
    pub name: String,
    pub opened_at: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct FavoriteFile {
    pub path: String,
    pub name: String,
    pub added_at: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SavedTab {
    /// Path relative to the workspace root
    pub rel: String,
    /// Cursor line / column to restore after restart (1-based)
    pub line: u32,
    pub col: u32,
    pub pinned: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub word_wrap: Option<bool>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Session {
    pub recent: Vec<RecentWorkspace>,
    pub favorite_files: Vec<FavoriteFile>,
    pub last_workspace: Option<String>,
    /// Multi-root workspace: every root opened last time
    pub roots: Vec<String>,
    pub active_root: Option<String>,
    /// Files open last time (restore the editing scene on restart)
    pub tabs: Vec<SavedTab>,
    /// Which root those files belong to
    pub open_root: Option<String>,
    /// Active file last time (relative path)
    pub active_tab: Option<String>,
    /// Same as above: keep unknown fields so alternating versions does not lose the session
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

fn config_dir(app: &AppHandle) -> AppResult<PathBuf> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| AppError::p("config.noDir", [("error", e.to_string())]))?;
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn read_json<T: for<'de> Deserialize<'de> + Default>(path: &Path) -> T {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_default(),
        Err(_) => T::default(),
    }
}

/// Atomic write: write a temp file then rename, so config is never left corrupted.
fn write_json<T: Serialize>(path: &Path, value: &T) -> AppResult<()> {
    let dir = path
        .parent()
        .ok_or_else(|| AppError::c("config.invalidPath"))?;
    fs::create_dir_all(dir)?;
    let text = serde_json::to_vec_pretty(value)
        .map_err(|e| AppError::p("config.serializeFailed", [("error", e.to_string())]))?;
    // Temp name carries pid + counter: two windows writing the same config never share a file,
    // otherwise the first rename eats the other's temp file and one save is silently lost.
    paths::write_atomic(path, &text)?;
    Ok(())
}

/// Retired keys are dropped from `extra` on load as well, so a broadcast never carries them
pub fn read_settings(app: &AppHandle) -> Settings {
    let path = config_dir(app)
        .map(|d| d.join("settings.json"))
        .unwrap_or_else(|_| PathBuf::from("settings.json"));
    let mut settings: Settings = read_json(&path);
    for key in RETIRED_SETTING_KEYS {
        settings.extra.remove(*key);
    }
    settings
}

pub fn read_session(app: &AppHandle) -> Session {
    let path = config_dir(app)
        .map(|d| d.join("session.json"))
        .unwrap_or_else(|_| PathBuf::from("session.json"));
    read_json(&path)
}

#[tauri::command(async)]
pub fn load_settings(app: AppHandle) -> Settings {
    read_settings(&app)
}

/// When schemaVersion changes (upgrade / migration / downgrade), keep the old file as `settings.json.bak`.
/// A bad migration or a version rollback can then recover the original settings from it.
fn backup_before_schema_change(path: &Path, next_version: u32) {
    let Ok(bytes) = fs::read(path) else {
        return;
    };
    let previous = serde_json::from_slice::<serde_json::Value>(&bytes)
        .ok()
        .and_then(|value| value.get("schemaVersion").and_then(|v| v.as_u64()))
        .unwrap_or(0) as u32;
    if previous == next_version {
        return;
    }
    let _ = fs::write(path.with_file_name("settings.json.bak"), &bytes);
}

#[tauri::command(async)]
pub fn save_settings(app: AppHandle, mut settings: Settings) -> AppResult<()> {
    // Retired keys must not come back: they arrive through the flatten fallback, and writing them
    // out again would resurrect a value no version reads any more.
    for key in RETIRED_SETTING_KEYS {
        settings.extra.remove(*key);
    }
    // Serialize writes: IPC commands run concurrently on the thread pool, so appearance (immediate)
    // and layout (debounced) saves may arrive together; last wins, but the file must be complete.
    {
        let _guard = SETTINGS_LOCK.lock();
        let dir = config_dir(&app)?;
        let path = dir.join("settings.json");
        backup_before_schema_change(&path, settings.schema_version);
        write_json(&path, &settings)?;
    }
    // Broadcast to other windows: appearance settings like appearance / palette slots / icon set must
    // stay global; windows only apply them and never write back, so they cannot overwrite each other
    // (outside the lock so others can write now).
    crate::menu_bar::sync_enabled(&app, settings.agent_enabled && settings.agent_menu_bar_progress);
    let _ = app.emit("settings:changed", &settings);
    Ok(())
}

/// Settings this version dropped; mirrors `RETIRED_KEYS` in src/store/settings.ts
const RETIRED_SETTING_KEYS: &[&str] = &["breadcrumbs", "activityBarTasksVisible", "tasksEnabled", "theme", "focusModeEnabled"];

/// Appearance mode -> native window appearance (titlebar / scrollbars / traffic lights).
/// `system` returns None so macOS keeps following the OS instead of pinning one side.
pub fn native_theme(settings: &Settings) -> Option<tauri::Theme> {
    match settings.appearance.as_str() {
        "system" => None,
        "light" => Some(tauri::Theme::Light),
        "dark" => Some(tauri::Theme::Dark),
        // Unknown mode (config written by a newer build): fall back to the side of the day palette.
        _ => Some(if is_light_theme(&settings.theme_light) {
            tauri::Theme::Light
        } else {
            tauri::Theme::Dark
        }),
    }
}

/// Light palettes, kept in sync with `Palette.group` in src/theme/palettes.ts
fn is_light_theme(theme: &str) -> bool {
    matches!(
        theme,
        "tide"
            | "light-modern"
            | "light"
            | "github-light"
            | "xcode-light"
            | "solarized-light"
            | "one-light"
            | "catppuccin-latte"
            | "rose-pine-dawn"
            | "eyecare"
    )
}

/// Worktrees share Git metadata but never a window or editing session. Use the actual
/// granted directory as identity. Neither the root nor any saved path becomes a filename.
pub(crate) fn project_session_dir(
    app: &AppHandle,
    state: &AppState,
    owner: &str,
    root: &str,
) -> AppResult<PathBuf> {
    let path = state.authorize_window(owner, root)?;
    if !path.is_dir() || path.to_string_lossy() != root {
        return Err(AppError::c("workspace.notAuthorized"));
    }
    let key = format!("{:x}", Sha256::digest(root.as_bytes()));
    Ok(config_dir(app)?.join("project-sessions").join(key))
}

#[tauri::command(async)]
pub fn load_session(
    app: AppHandle,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
    root: Option<String>,
) -> AppResult<Session> {
    let Some(root) = root else { return Ok(read_session(&app)); };
    let path = project_session_dir(&app, &state, window.label(), &root)?.join("editor.json");
    let _guard = SESSION_LOCK.lock();
    let session = match fs::metadata(&path) {
        Ok(meta) if meta.len() <= MAX_EDITOR_SESSION_BYTES => read_json(&path),
        Ok(_) => return Err(AppError::c("config.invalidPath")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => read_session(&app),
        Err(e) => return Err(e.into()),
    };
    Ok(if session.open_root.as_deref() == Some(root.as_str()) { session } else { Session::default() })
}

#[tauri::command(async)]
pub fn save_session(app: AppHandle, session: Session) -> AppResult<()> {
    let _guard = SESSION_LOCK.lock();
    let dir = config_dir(&app)?;
    let path = dir.join("session.json");
    // recent is maintained by remember_recent / remove_recent only:
    // here we store layout fields only, so windows cannot overwrite each other with stale lists.
    let mut stored: Session = read_json(&path);
    if !merge_layout(&mut stored, session) {
        return Ok(());
    }
    write_json(&path, &stored)
}

// Compare against the locked disk snapshot. Another window can change the last project.
fn merge_layout(stored: &mut Session, session: Session) -> bool {
    if stored.last_workspace == session.last_workspace
        && stored.roots == session.roots
        && stored.active_root == session.active_root
    {
        return false;
    }
    stored.last_workspace = session.last_workspace;
    stored.roots = session.roots;
    stored.active_root = session.active_root;
    true
}

const MAX_EDITOR_SESSION_BYTES: u64 = 256 * 1024;

#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ProjectLayout {
    panes: Vec<SavedPane>,
    focus: String,
    orientation: Option<String>,
    ratio: f64,
    expanded: Vec<String>,
    terminal_visible: bool,
    terminals: Vec<SavedTerminal>,
}

#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(default)]
struct SavedPane {
    order: Vec<String>,
    active: Option<String>,
    scroll: Vec<SavedScroll>,
}

#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(default)]
struct SavedScroll {
    #[serde(rename = "ref")]
    reference: String,
    top: f64,
    left: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    line: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    offset: Option<f64>,
}

#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(default)]
struct SavedTerminal {
    rel: String,
    pinned: Option<String>,
    selected: bool,
}

/// Only presentation metadata goes into the session. Recovery text and chat transcripts
/// have separate storage, consent and cleanup policies.
#[tauri::command(async)]
pub fn save_open_tabs(
    app: AppHandle,
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
    root: String,
    tabs: Vec<SavedTab>,
    active: Option<String>,
    layout: ProjectLayout,
) -> AppResult<()> {
    let path = project_session_dir(&app, &state, window.label(), &root)?.join("editor.json");
    let mut stored = Session {
        open_root: Some(root),
        tabs: tabs.into_iter().take(20).collect(),
        active_tab: active,
        ..Session::default()
    };
    let layout = serde_json::to_value(layout)
        .map_err(|e| AppError::p("config.serializeFailed", [("error", e.to_string())]))?;
    stored.extra.insert("projectLayout".into(), layout);
    let text = serde_json::to_vec(&stored)
        .map_err(|e| AppError::p("config.serializeFailed", [("error", e.to_string())]))?;
    if text.len() as u64 > MAX_EDITOR_SESSION_BYTES {
        return Err(AppError::c("config.invalidPath"));
    }
    let _guard = SESSION_LOCK.lock();
    fs::create_dir_all(path.parent().ok_or_else(|| AppError::c("config.invalidPath"))?)?;
    paths::write_atomic(&path, &text)?;
    Ok(())
}

fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Move the path to the top of "recent" when a project opens; returns the new list.
#[tauri::command(async)]
pub fn remember_recent(
    app: AppHandle,
    path: String,
    name: String,
) -> AppResult<Vec<RecentWorkspace>> {
    let _guard = SESSION_LOCK.lock();
    let dir = config_dir(&app)?;
    let file = dir.join("session.json");
    let mut session: Session = read_json(&file);
    session.recent.retain(|r| r.path != path);
    session.recent.insert(
        0,
        RecentWorkspace {
            path,
            name,
            opened_at: now_millis(),
        },
    );
    session.recent.truncate(16);
    write_json(&file, &session)?;
    let list = session.recent.clone();
    let _ = app.emit("session:recent-changed", &list);
    Ok(list)
}

/// Remove one "recent" entry; returns the new list.
#[tauri::command(async)]
pub fn remove_recent(app: AppHandle, path: String) -> AppResult<Vec<RecentWorkspace>> {
    let _guard = SESSION_LOCK.lock();
    let dir = config_dir(&app)?;
    let file = dir.join("session.json");
    let mut session: Session = read_json(&file);
    session.recent.retain(|r| r.path != path);
    write_json(&file, &session)?;
    let list = session.recent.clone();
    let _ = app.emit("session:recent-changed", &list);
    Ok(list)
}

/// Add file paths selected by the user to the global favorites list.
#[tauri::command(async)]
pub fn add_favorite_files(app: AppHandle, paths: Vec<String>) -> AppResult<Vec<FavoriteFile>> {
    let mut added = Vec::with_capacity(paths.len());
    for raw in paths {
        let path = PathBuf::from(raw);
        let metadata = fs::symlink_metadata(&path).map_err(|error| AppError::io(&path, error))?;
        if !metadata.file_type().is_file() {
            return Err(AppError::p("fs.notAFile", [("path", path.display().to_string())]));
        }
        let path = fs::canonicalize(&path).map_err(|error| AppError::io(&path, error))?;
        let name = path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default();
        if name.is_empty() {
            return Err(AppError::p("fs.notAFile", [("path", path.display().to_string())]));
        }
        let path = path.to_string_lossy().into_owned();
        if !added.iter().any(|item: &FavoriteFile| item.path == path) {
            added.push(FavoriteFile { path, name, added_at: now_millis() });
        }
    }
    if added.is_empty() {
        return Ok(read_session(&app).favorite_files);
    }

    let _guard = SESSION_LOCK.lock();
    let dir = config_dir(&app)?;
    let file = dir.join("session.json");
    let mut session: Session = read_json(&file);
    let added_paths: std::collections::HashSet<_> = added.iter().map(|item| item.path.clone()).collect();
    session.favorite_files.retain(|item| !added_paths.contains(&item.path));
    added.extend(session.favorite_files);
    session.favorite_files = added;
    write_json(&file, &session)?;
    let list = session.favorite_files.clone();
    let _ = app.emit("session:favorite-files-changed", &list);
    Ok(list)
}

/// Remove a file from favorites without touching the file on disk.
#[tauri::command(async)]
pub fn remove_favorite_file(app: AppHandle, path: String) -> AppResult<Vec<FavoriteFile>> {
    let _guard = SESSION_LOCK.lock();
    let dir = config_dir(&app)?;
    let file = dir.join("session.json");
    let mut session: Session = read_json(&file);
    session.favorite_files.retain(|item| item.path != path);
    write_json(&file, &session)?;
    let list = session.favorite_files.clone();
    let _ = app.emit("session:favorite-files-changed", &list);
    Ok(list)
}

/// Delete exactly one favorited regular file, then remove its favorite entry.
#[tauri::command(async)]
pub fn delete_favorite_file(app: AppHandle, path: String) -> AppResult<Vec<FavoriteFile>> {
    let _guard = SESSION_LOCK.lock();
    let dir = config_dir(&app)?;
    let file = dir.join("session.json");
    let mut session: Session = read_json(&file);
    if !session.favorite_files.iter().any(|item| item.path == path) {
        return Err(AppError::c("favorites.notFavorite"));
    }
    let target = PathBuf::from(&path);
    let metadata = fs::symlink_metadata(&target).map_err(|error| AppError::io(&target, error))?;
    if !metadata.file_type().is_file() {
        return Err(AppError::p("fs.notAFile", [("path", target.display().to_string())]));
    }
    fs::remove_file(&target).map_err(|error| AppError::io(&target, error))?;
    session.favorite_files.retain(|item| item.path != path);
    write_json(&file, &session)?;
    let list = session.favorite_files.clone();
    let _ = app.emit("session:favorite-files-changed", &list);
    Ok(list)
}

fn is_favorite_path(favorites: &[FavoriteFile], path: &str) -> bool {
    favorites.iter().any(|favorite| favorite.path == path)
}

/// Reveal an exact, globally favorited file without granting its parent folder as a workspace.
#[tauri::command(async)]
pub fn reveal_favorite_file(app: AppHandle, path: String) -> AppResult<()> {
    let favorited = {
        let _guard = SESSION_LOCK.lock();
        is_favorite_path(&read_session(&app).favorite_files, &path)
    };
    if !favorited {
        return Err(AppError::c("favorites.notFavorite"));
    }
    let requested = PathBuf::from(&path);
    let canonical = fs::canonicalize(&requested).map_err(|error| AppError::io(&requested, error))?;
    if canonical.to_string_lossy().as_ref() != path.as_str() {
        return Err(AppError::c("path.outsideWorkspace"));
    }
    let metadata =
        fs::symlink_metadata(&canonical).map_err(|error| AppError::io(&canonical, error))?;
    if !metadata.file_type().is_file() {
        return Err(AppError::p("fs.notAFile", [("path", canonical.display().to_string())]));
    }
    crate::commands::fs::reveal_in_file_manager(&canonical)
}

#[cfg(test)]
mod compat {
    //! Config compatibility: upgrades / downgrades / field changes must never "reset" user settings.

    use super::{is_favorite_path, FavoriteFile, Session, Settings};

    #[test]
    fn workspace_layout_retains_placement_without_terminal_or_draft_payloads() {
        let layout: super::ProjectLayout = serde_json::from_value(serde_json::json!({
            "panes": [{"order":["file:lib.rs", "chat:a"], "active":"chat:a", "draft":"private"}],
            "orientation": "column", "focus": "secondary", "ratio": 0.6,
            "terminalVisible": true,
            "terminals": [{"rel": "src", "pinned": "left", "selected": true,
                "command": "run", "ptyId": "process", "output": "private"}],
        })).expect("workspace metadata");
        let stored = serde_json::to_value(layout).expect("saved layout");
        assert_eq!(stored["panes"][0]["active"], "chat:a");
        assert!(stored["panes"][0].get("draft").is_none());
        assert_eq!(stored["terminalVisible"], true);
        assert_eq!(stored["terminals"][0], serde_json::json!({
            "rel":"src", "selected":true, "pinned":"left"
        }));
    }

    #[test]
    fn saved_tabs_preserve_explicit_wrap_and_accept_older_sessions() {
        let older: super::SavedTab = serde_json::from_str(r#"{"rel":"a.ts","line":3,"col":1}"#).unwrap();
        assert!(!older.pinned);
        assert_eq!(older.word_wrap, None);
        let saved = super::SavedTab {
            pinned: true,
            word_wrap: Some(false),
            ..older
        };
        let json = serde_json::to_value(&saved).unwrap();
        assert_eq!(json["wordWrap"], false);
        let restored: super::SavedTab = serde_json::from_value(json).unwrap();
        assert!(restored.pinned);
        assert_eq!(restored.word_wrap, Some(false));
    }

    #[test]
    fn favorite_files_default_empty_and_round_trip() {
        let legacy: Session = serde_json::from_str(r#"{"recent":[]}"#).expect("legacy session");
        assert!(legacy.favorite_files.is_empty());

        let session: Session = serde_json::from_value(serde_json::json!({
            "favoriteFiles": [{ "path": "/repo/src/main.rs", "name": "main.rs", "addedAt": 42 }]
        }))
        .expect("session with favorites");
        assert_eq!(session.favorite_files, vec![FavoriteFile {
            path: "/repo/src/main.rs".into(), name: "main.rs".into(), added_at: 42,
        }]);
        assert_eq!(serde_json::to_value(session).unwrap()["favoriteFiles"][0]["path"], "/repo/src/main.rs");
    }

    #[test]
    fn reveal_only_accepts_an_exact_favorite_path() {
        let favorites = vec![FavoriteFile {
            path: "/repo/src/main.rs".into(),
            name: "main.rs".into(),
            added_at: 1,
        }];
        assert!(is_favorite_path(&favorites, "/repo/src/main.rs"));
        assert!(!is_favorite_path(&favorites, "/repo/src/../secret.rs"));
        assert!(!is_favorite_path(&favorites, "/repo/src/other.rs"));
    }

    #[test]
    fn terminal_styles_are_independent_and_normalize_invalid_values() {
        let settings: Settings =
            serde_json::from_str(r#"{"fontWeight":700,"fontItalic":true}"#).unwrap();
        assert_eq!(settings.terminal_font_weight, 400);
        assert!(!settings.terminal_font_italic);
        let styled: Settings = serde_json::from_str(
            r#"{"terminalFontWeight":800,"terminalFontItalic":true,"futureFont":7}"#,
        )
        .unwrap();
        let output = serde_json::to_value(styled).unwrap();
        assert_eq!(output["terminalFontWeight"], 800);
        assert_eq!(output["terminalFontItalic"], true);
        assert_eq!(output["futureFont"], 7);
        let invalid: Settings =
            serde_json::from_str(r#"{"terminalFontWeight":355,"terminalFontItalic":"true"}"#)
                .unwrap();
        assert_eq!(invalid.terminal_font_weight, 400);
        assert!(!invalid.terminal_font_italic);
    }

    /// Fields written by a newer version that this one does not know must survive a read-write roundtrip
    #[test]
    fn unknown_settings_fields_survive_roundtrip() {
        let raw = r#"{
            "schemaVersion": 6,
            "theme": "dracula",
            "focusModeEnabled": false,
            "formatMode": "off",
            "futureFeatureFlag": true,
            "futureNested": { "a": 1 }
        }"#;
        let mut settings: Settings = serde_json::from_str(raw).expect("parse");
        // The retired single `theme` key survives as an unknown field until save_settings drops it
        assert_eq!(settings.extra.get("theme").and_then(|v| v.as_str()), Some("dracula"));
        for key in super::RETIRED_SETTING_KEYS {
            settings.extra.remove(*key);
        }
        settings.theme_dark = "nord".into();
        let out = serde_json::to_value(&settings).expect("serialize");
        assert_eq!(out["themeDark"], "nord");
        assert_eq!(out["appearance"], "system");
        assert_eq!(out["futureFeatureFlag"], true);
        assert_eq!(out["futureNested"]["a"], 1);
        assert!(out.get("focusModeEnabled").is_none());
        assert!(out.get("theme").is_none(), "a retired key must not be written back");
        assert!(
            out.get("extra").is_none(),
            "flatten must not add an extra key"
        );
    }

    /// Fields missing from an old config fall back to defaults; existing values stay untouched
    #[test]
    fn missing_settings_fields_fall_back_to_defaults() {
        let settings: Settings = serde_json::from_str(r#"{"themeDark":"nord"}"#).expect("parse");
        assert_eq!(settings.theme_dark, "nord");
        assert_eq!(settings.appearance, "system");
        assert_eq!(settings.theme_light, "tide");
        assert_eq!(settings.git_locale, "en");
        assert_eq!(settings.git_graph_scope, "all");
        assert!(!settings.git_graph_ascending);
        assert!(settings.git_graph_remote);
        assert!(settings.git_graph_tags);
        assert_eq!(settings.format_mode, "off");
        assert_eq!(settings.format_tool, "auto");
        assert_eq!(settings.tab_size, 2);
        assert_eq!(settings.agent_composer_height, 90);
        assert_eq!(settings.agent_default_permission_mode, "workspace-write");
        assert_eq!(settings.font_size, 14);
        assert_eq!(settings.ui_font_size, 13);
        assert_eq!(settings.terminal_font_size, 13);
        assert!(settings.agent_history_enabled);
        assert!(settings.agent_menu_bar_progress);
        assert!(settings.agent_task_alerts);
        assert!(!settings.agent_recovery);
        assert!(settings.agent_custom_prompt.is_empty());
        assert!(settings.go_live_enabled);
        assert!(settings.activity_bar_welcome_visible);
        assert!(settings.activity_bar_git_visible);
        assert!(!settings.activity_bar_structure_visible);
        assert!(settings.favorite_files_visible);
        assert!(settings.symbol_ruler);
        assert!(!settings.auto_save);
        assert!(!settings.editor_recovery);
        assert_eq!(settings.font_weight, 400);
        assert_eq!(settings.ui_font_weight, 400);
        assert!(!settings.font_italic);
        assert!(!settings.ui_font_italic);
        assert!(settings.rainbow_brackets);
        assert!(settings.inline_blame);
    }

    #[test]
    fn unused_import_dimming_defaults_on_for_older_settings() {
        let settings: Settings = serde_json::from_str(r#"{"schemaVersion":31}"#).unwrap();
        assert!(settings.dim_unused_imports);
    }

    #[test]
    fn symbol_ruler_defaults_on_and_preserves_off() {
        let legacy: Settings = serde_json::from_str(r#"{"schemaVersion":32}"#).unwrap();
        assert!(legacy.symbol_ruler);
        for invalid in [serde_json::json!(null), serde_json::json!(7), serde_json::json!("broken")] {
            let settings: Settings = serde_json::from_value(serde_json::json!({
                "symbolRuler": invalid,
                "fontSize": 19,
            }))
            .unwrap();
            assert!(settings.symbol_ruler);
            assert_eq!(settings.font_size, 19);
        }
        let hidden: Settings = serde_json::from_str(r#"{"symbolRuler":false}"#).unwrap();
        assert!(!hidden.symbol_ruler);
        assert_eq!(serde_json::to_value(hidden).unwrap()["symbolRuler"], false);
    }

    #[test]
    fn saved_inline_blame_preference_survives_the_new_default() {
        let settings: Settings =
            serde_json::from_str(r#"{"schemaVersion":27,"inlineBlame":false}"#).expect("parse");
        assert!(!settings.inline_blame);
    }

    #[test]
    fn custom_prompt_defaults_empty_and_round_trips() {
        let legacy: Settings = serde_json::from_str(r#"{"schemaVersion":28}"#).unwrap();
        assert!(legacy.agent_custom_prompt.is_empty());

        let saved: Settings =
            serde_json::from_str(r#"{"agentCustomPrompt":"Use tabs and keep diffs small."}"#)
                .unwrap();
        assert_eq!(saved.agent_custom_prompt, "Use tabs and keep diffs small.");
        assert_eq!(
            serde_json::to_value(saved).unwrap()["agentCustomPrompt"],
            "Use tabs and keep diffs small."
        );
    }

    #[test]
    fn fractional_integer_settings_round_instead_of_failing() {
        let settings: Settings = serde_json::from_value(serde_json::json!({
            "schemaVersion": 26.4,
            "fontSize": 14.6,
            "uiFontSize": 13.5,
            "terminalFontSize": 13.7,
            "terminalScrollback": 2000.2,
            "tabSize": 2.4,
            "agentComposerHeight": 90.6,
            "sidebarWidth": 245.3663787841797,
            "panelHeight": 320.7,
            "futureField": "keep"
        }))
        .expect("fractional integer settings");
        assert_eq!(settings.schema_version, 26);
        assert_eq!(settings.font_size, 15);
        assert_eq!(settings.ui_font_size, 14);
        assert_eq!(settings.terminal_font_size, 14);
        assert_eq!(settings.terminal_scrollback, 2000);
        assert_eq!(settings.tab_size, 2);
        assert_eq!(settings.agent_composer_height, 91);
        assert_eq!(settings.sidebar_width, 245);
        assert_eq!(settings.panel_height, 321);

        let output = serde_json::to_value(settings).expect("serialize rounded settings");
        assert_eq!(output["sidebarWidth"], 245);
        assert_eq!(output["panelHeight"], 321);
        assert_eq!(output["futureField"], "keep");
    }

    #[test]
    fn font_styles_round_trip_and_invalid_fields_do_not_reset_settings() {
        let valid: Settings = serde_json::from_value(serde_json::json!({
            "fontWeight": 700, "fontItalic": true, "uiFontWeight": 300,
            "uiFontItalic": true, "rainbowBrackets": false, "futureStyle": "keep"
        }))
        .expect("font styles");
        let output = serde_json::to_value(valid).expect("serialize font styles");
        assert_eq!(output["fontWeight"], 700);
        assert_eq!(output["uiFontWeight"], 300);
        assert_eq!(output["fontItalic"], true);
        assert_eq!(output["uiFontItalic"], true);
        assert_eq!(output["rainbowBrackets"], false);
        assert_eq!(output["futureStyle"], "keep");
        for invalid in [
            serde_json::json!(null),
            serde_json::json!("700"),
            serde_json::json!(350),
            serde_json::json!(-100),
            serde_json::json!(1000),
            serde_json::json!(700.5),
        ] {
            let value: Settings = serde_json::from_value(serde_json::json!({
                "fontSize": 19, "fontWeight": invalid, "uiFontWeight": invalid,
                "fontItalic": invalid, "uiFontItalic": invalid, "rainbowBrackets": invalid
            }))
            .expect("invalid styles preserve unrelated settings");
            assert_eq!(value.font_size, 19);
            assert_eq!(value.font_weight, 400);
            assert_eq!(value.ui_font_weight, 400);
            assert!(!value.font_italic);
            assert!(!value.ui_font_italic);
            assert!(value.rainbow_brackets);
        }
    }

    #[test]
    fn appearance_mode_drives_the_native_window_theme() {
        // `matches!` keeps this independent of whether tauri::Theme derives PartialEq in this version
        let dark = Settings::default();
        assert!(super::native_theme(&dark).is_none(), "system follows the OS");

        let light = Settings { appearance: "light".into(), ..Settings::default() };
        assert!(matches!(super::native_theme(&light), Some(tauri::Theme::Light)));

        let night = Settings { appearance: "dark".into(), ..Settings::default() };
        assert!(matches!(super::native_theme(&night), Some(tauri::Theme::Dark)));

        // A mode this build does not know falls back to the day palette's side instead of pinning dark
        let unknown = Settings { appearance: "sepia".into(), ..Settings::default() };
        assert!(matches!(super::native_theme(&unknown), Some(tauri::Theme::Light)));
    }

    #[test]
    fn git_locale_defaults_and_invalid_values_do_not_reset_other_settings() {
        let missing: Settings = serde_json::from_str(r#"{"themeDark":"nord"}"#).unwrap();
        assert_eq!(missing.git_locale, "en");
        assert_eq!(missing.theme_dark, "nord");

        for raw in [r#"{"gitLocale":"de","themeDark":"nord"}"#, r#"{"gitLocale":null,"themeDark":"nord"}"#] {
            let settings: Settings = serde_json::from_str(raw).unwrap();
            assert_eq!(settings.git_locale, "en");
            assert_eq!(settings.theme_dark, "nord");
        }
        let supported: Settings = serde_json::from_str(r#"{"gitLocale":"ru"}"#).unwrap();
        assert_eq!(supported.git_locale, "ru");
    }

    #[test]
    fn git_graph_preferences_default_visible_and_preserve_user_overrides() {
        let settings: Settings = serde_json::from_value(serde_json::json!({
            "gitGraphScope": "current",
            "gitGraphAscending": true,
            "gitGraphRemote": false,
            "gitGraphTags": false
        })).expect("graph preferences");
        let output = serde_json::to_value(settings).expect("serialize graph preferences");
        assert_eq!(output["gitGraphScope"], "current");
        assert_eq!(output["gitGraphAscending"], true);
        assert_eq!(output["gitGraphRemote"], false);
        assert_eq!(output["gitGraphTags"], false);

        let invalid: Settings = serde_json::from_str(r#"{"gitGraphScope":"branch","gitGraphAscending":"old","gitGraphRemote":null}"#).unwrap();
        assert_eq!(invalid.git_graph_scope, "all");
        assert!(!invalid.git_graph_ascending);
        assert!(invalid.git_graph_remote);
        assert!(invalid.git_graph_tags);
    }

    #[test]
    fn agent_preferences_survive_roundtrip() {
        for mode in ["read-only", "workspace-write", "full-access"] {
            let raw = serde_json::json!({
                "schemaVersion": 11,
                "agentDefaultProvider": "codex",
                "agentDefaultModel": "custom-model",
                "agentDefaultEffort": "high",
                "agentDefaultPermissionMode": mode,
                "futurePreference": true
            });
            let settings: Settings = serde_json::from_value(raw).expect("parse settings");
            let out = serde_json::to_value(&settings).expect("serialize settings");
            assert_eq!(out["agentDefaultProvider"], "codex");
            assert_eq!(out["agentDefaultModel"], "custom-model");
            assert_eq!(out["agentDefaultEffort"], "high");
            assert_eq!(out["agentDefaultPermissionMode"], mode);
            assert_eq!(out["futurePreference"], true);
        }
    }

    #[test]
    fn agent_history_preference_defaults_on_and_round_trips_off() {
        let legacy: Settings =
            serde_json::from_str(r#"{"schemaVersion":12}"#).expect("legacy settings");
        assert!(legacy.agent_history_enabled);
        let settings: Settings =
            serde_json::from_value(serde_json::json!({ "agentHistoryEnabled": false }))
                .expect("settings");
        let out = serde_json::to_value(settings).expect("serialize settings");
        assert_eq!(out["agentHistoryEnabled"], false);
    }

    #[test]
    fn task_alerts_default_on_and_round_trip_off() {
        let legacy: Settings = serde_json::from_value(serde_json::json!({})).unwrap();
        assert!(legacy.agent_task_alerts);
        assert!(!legacy.agent_task_sounds);
        assert!(
            legacy.agent_completed_sound
                && legacy.agent_waiting_sound
                && legacy.agent_plan_sound
                && legacy.agent_failed_sound
        );
        let sounds: Settings = serde_json::from_value(serde_json::json!({
            "agentTaskSounds": true, "agentWaitingSound": false, "agentPlanSound": false
        })).unwrap();
        assert!(sounds.agent_task_sounds && !sounds.agent_waiting_sound && !sounds.agent_plan_sound);
        assert!(legacy.notification_center_enabled);
        let disabled: Settings = serde_json::from_value(serde_json::json!({
            "notificationCenterEnabled": false, "agentTaskSounds": false
        })).unwrap();
        assert!(!disabled.agent_task_sounds);
        assert!(!disabled.notification_center_enabled);
        assert!(!legacy.agent_recovery);
        let enabled: Settings = serde_json::from_value(serde_json::json!({ "agentRecovery": true })).unwrap();
        assert_eq!(serde_json::to_value(enabled).unwrap()["agentRecovery"], true);
        let invalid: Settings = serde_json::from_value(serde_json::json!({ "agentRecovery": "true" })).unwrap();
        assert!(!invalid.agent_recovery);
        let muted: Settings = serde_json::from_value(serde_json::json!({ "agentTaskAlerts": false })).unwrap();
        assert_eq!(serde_json::to_value(muted).unwrap()["agentTaskAlerts"], false);
    }

    #[test]
    fn agent_menu_bar_progress_defaults_on_and_round_trips_off() {
        let legacy: Settings =
            serde_json::from_str(r#"{"schemaVersion":33}"#).expect("legacy settings");
        assert!(legacy.agent_menu_bar_progress);
        let settings: Settings =
            serde_json::from_value(serde_json::json!({ "agentMenuBarProgress": false }))
                .expect("settings");
        let out = serde_json::to_value(settings).expect("serialize settings");
        assert_eq!(out["agentMenuBarProgress"], false);
    }

    #[test]
    fn activity_bar_visibility_uses_per_icon_defaults_for_missing_and_invalid_values() {
        let legacy: Settings = serde_json::from_str(r#"{"schemaVersion":15}"#).unwrap();
        assert!(legacy.activity_bar_welcome_visible);
        assert!(legacy.activity_bar_git_visible);
        assert!(!legacy.activity_bar_structure_visible);
        for invalid in [
            serde_json::json!(null),
            serde_json::json!(7),
            serde_json::json!("broken"),
        ] {
            let settings: Settings = serde_json::from_value(serde_json::json!({
                "activityBarWelcomeVisible": invalid,
                "activityBarGitVisible": invalid,
                "activityBarStructureVisible": invalid,
                "fontSize": 19,
            }))
            .unwrap();
            assert!(settings.activity_bar_welcome_visible);
            assert!(settings.activity_bar_git_visible);
            assert!(!settings.activity_bar_structure_visible);
            assert_eq!(settings.font_size, 19);
        }
        let saved: Settings = serde_json::from_str(
            r#"{"activityBarGitVisible":false,"activityBarStructureVisible":true}"#,
        )
        .unwrap();
        let out = serde_json::to_value(saved).unwrap();
        assert_eq!(out["activityBarStructureVisible"], true);
        assert_eq!(out["activityBarGitVisible"], false);
    }

    #[test]
    fn favorite_files_visibility_defaults_on_and_tolerates_invalid_values() {
        let legacy: Settings = serde_json::from_str(r#"{"schemaVersion":26}"#).unwrap();
        assert!(legacy.favorite_files_visible);
        for invalid in [serde_json::json!(null), serde_json::json!(7), serde_json::json!("broken")] {
            let settings: Settings = serde_json::from_value(serde_json::json!({
                "favoriteFilesVisible": invalid,
                "fontSize": 19,
            }))
            .unwrap();
            assert!(settings.favorite_files_visible);
            assert_eq!(settings.font_size, 19);
        }
        let hidden: Settings = serde_json::from_str(r#"{"favoriteFilesVisible":false}"#).unwrap();
        assert!(!hidden.favorite_files_visible);
        assert_eq!(serde_json::to_value(hidden).unwrap()["favoriteFilesVisible"], false);
    }

    #[test]
    fn go_live_defaults_on_and_round_trips_off() {
        let legacy: Settings = serde_json::from_str(r#"{"schemaVersion":17}"#).unwrap();
        assert!(legacy.go_live_enabled);
        for invalid in [
            serde_json::json!(null),
            serde_json::json!(7),
            serde_json::json!("broken"),
        ] {
            let settings: Settings = serde_json::from_value(serde_json::json!({
                "goLiveEnabled": invalid,
                "fontSize": 19,
            }))
            .unwrap();
            assert!(settings.go_live_enabled);
            assert_eq!(settings.font_size, 19);
        }
        let disabled: Settings = serde_json::from_str(r#"{"goLiveEnabled":false}"#).unwrap();
        let out = serde_json::to_value(disabled).unwrap();
        assert_eq!(out["goLiveEnabled"], false);
    }

    #[test]
    fn invalid_agent_permissions_preserve_other_settings() {
        for invalid in [
            serde_json::json!("unknown"),
            serde_json::json!(""),
            serde_json::json!(null),
            serde_json::json!(7),
        ] {
            let settings: Settings = serde_json::from_value(serde_json::json!({
                "fontSize": 17,
                "agentDefaultModel": "custom-model",
                "agentDefaultPermissionMode": invalid
            }))
            .expect("parse settings with invalid permissions");
            assert_eq!(settings.agent_default_permission_mode, "workspace-write");
            assert_eq!(settings.agent_default_model, "custom-model");
            assert_eq!(settings.font_size, 17);
        }
    }

    #[test]
    fn shortcuts_tolerate_invalid_fields_and_preserve_explicit_removals() {
        for invalid in [
            serde_json::json!(null),
            serde_json::json!(7),
            serde_json::json!([]),
        ] {
            let settings: Settings = serde_json::from_value(serde_json::json!({
                "fontSize": 19, "shortcutPreset": invalid, "shortcutOverrides": invalid
            }))
            .expect("invalid shortcut field must not reset settings");
            assert_eq!(settings.font_size, 19);
            assert_eq!(settings.shortcut_preset, "vscode");
            assert!(settings.shortcut_overrides.is_empty());
        }
        let settings: Settings = serde_json::from_value(serde_json::json!({
            "shortcutPreset": "idea",
            "shortcutOverrides": { "agent.ask": ["Mod+Shift+p"], "view.commands": [],
                "future.command": ["Mod+Shift+i"], "broken": 7, "mixed": [7, "Mod+s"] }
        }))
        .expect("shortcut overrides");
        let out = serde_json::to_value(settings).expect("serialize settings");
        assert_eq!(out["shortcutPreset"], "idea");
        assert_eq!(
            out["shortcutOverrides"]["view.commands"],
            serde_json::json!([])
        );
        assert_eq!(
            out["shortcutOverrides"]["future.command"],
            serde_json::json!(["Mod+Shift+i"])
        );
        assert_eq!(
            out["shortcutOverrides"]["mixed"],
            serde_json::json!(["Mod+s"])
        );
        assert!(out["shortcutOverrides"].get("broken").is_none());
    }

    /// A corrupted file must only yield Err and let read_json fall back to defaults, never panic
    #[test]
    fn broken_settings_are_rejected_not_panicking() {
        assert!(serde_json::from_str::<Settings>("{ not json").is_err());
    }

    #[test]
    fn layout_writes_follow_the_last_project_without_replacing_other_session_fields() {
        let mut stored = Session { active_tab: Some("main.rs".into()), ..Session::default() };
        let project = |root: &str| Session {
            last_workspace: Some(root.into()),
            active_root: Some(root.into()),
            roots: vec![root.into()],
            ..Session::default()
        };
        assert!(super::merge_layout(&mut stored, project("one")));
        assert!(!super::merge_layout(&mut stored, project("one")));
        assert!(super::merge_layout(&mut stored, project("two")));
        assert!(super::merge_layout(&mut stored, project("one")));
        assert_eq!(stored.active_tab.as_deref(), Some("main.rs"));
    }

    /// Session files must preserve unknown fields too
    #[test]
    fn unknown_session_fields_survive_roundtrip() {
        let raw = r#"{"lastWorkspace":"/tmp/p","futureField":[1,2,3]}"#;
        let session: Session = serde_json::from_str(raw).expect("parse");
        let out = serde_json::to_value(&session).expect("serialize");
        assert_eq!(out["lastWorkspace"], "/tmp/p");
        assert_eq!(out["futureField"][2], 3);
    }

    #[test]
    fn agent_menu_bar_windows_defaults_on_and_round_trips_off() {
        let legacy: Settings =
            serde_json::from_str(r#"{"schemaVersion":34}"#).expect("legacy settings");
        assert!(legacy.agent_menu_bar_windows);
        assert!(legacy.agent_menu_bar_recent_files);
        let settings: Settings = serde_json::from_value(
            serde_json::json!({ "agentMenuBarWindows": false, "agentMenuBarRecentFiles": false }),
        )
        .expect("settings");
        let out = serde_json::to_value(settings).expect("serialize settings");
        assert_eq!(out["agentMenuBarWindows"], false);
        assert_eq!(out["agentMenuBarRecentFiles"], false);
    }
}
