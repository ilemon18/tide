use crate::{
    error::{AppError, AppResult},
    paths,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use tauri::Manager;

static LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());
#[derive(Clone, Serialize, Deserialize)]
pub struct GitAction {
    pub id: String,
    pub name: String,
    pub command: String,
}
#[derive(Serialize)]
pub struct GitActions {
    pub revision: String,
    pub actions: Vec<GitAction>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Limits {
    actions: usize,
    name_bytes: usize,
    command_bytes: usize,
    config_bytes: u64,
}
#[derive(Deserialize)]
struct Preset {
    id: String,
    name: String,
    macos: String,
    linux: String,
    windows: String,
}
#[derive(Deserialize)]
struct Defaults {
    limits: Limits,
    defaults: Vec<Preset>,
}
fn defaults() -> &'static Defaults {
    static DATA: std::sync::OnceLock<Defaults> = std::sync::OnceLock::new();
    DATA.get_or_init(|| {
        serde_json::from_str(include_str!("../../../src/lib/gitActionDefaults.json"))
            .expect("bundled Git action defaults")
    })
}
fn preset_command<'a>(preset: &'a Preset, platform: &str) -> &'a str {
    match platform {
        "windows" => &preset.windows,
        "macos" => &preset.macos,
        _ => &preset.linux,
    }
}
fn move_async_tags_last(actions: &mut Vec<GitAction>) {
    if let Some(index) = actions.iter().position(|action| action.id == "async-tags") {
        if index + 1 < actions.len() {
            let action = actions.remove(index);
            actions.push(action);
        }
    }
}
fn path(app: &tauri::AppHandle) -> AppResult<PathBuf> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|error| AppError::new(error.to_string()))?
        .join("git-actions.json"))
}
fn validate(actions: &[GitAction]) -> AppResult<()> {
    let limits = &defaults().limits;
    let mut ids = std::collections::HashSet::new();
    if actions.len() > limits.actions {
        return Err(AppError::c("git.outputLimit"));
    }
    for action in actions {
        if action.id.is_empty()
            || action.id.len() > 64
            || !action
                .id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
            || !ids.insert(&action.id)
            || action.name.trim().is_empty()
            || action.command.trim().is_empty()
            || action.command.contains('\0')
        {
            return Err(AppError::c("git.invalidQuery"));
        }
        if action.name.len() > limits.name_bytes || action.command.len() > limits.command_bytes {
            return Err(AppError::c("git.outputLimit"));
        }
    }
    Ok(())
}
fn read(path: &Path) -> AppResult<GitActions> {
    let bytes = match std::fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() => {
            return Err(AppError::c("fs.symlinkUnsupported"))
        }
        Ok(meta) if !meta.is_file() => return Err(AppError::c("git.invalidQuery")),
        Ok(meta) if meta.len() > defaults().limits.config_bytes => {
            return Err(AppError::c("git.outputLimit"))
        }
        Ok(_) => {
            use std::io::Read;
            let mut bytes = Vec::new();
            std::fs::File::open(path)?
                .take(defaults().limits.config_bytes + 1)
                .read_to_end(&mut bytes)?;
            if bytes.len() as u64 > defaults().limits.config_bytes {
                return Err(AppError::c("git.outputLimit"));
            }
            bytes
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => vec![],
        Err(error) => return Err(AppError::io(path, error)),
    };
    let mut actions: Vec<GitAction> = if bytes.is_empty() {
        defaults()
            .defaults
            .iter()
            .map(|preset| GitAction {
                id: preset.id.clone(),
                name: preset.name.clone(),
                command: preset_command(
                    preset,
                    if cfg!(windows) {
                        "windows"
                    } else if cfg!(target_os = "macos") {
                        "macos"
                    } else {
                        "linux"
                    },
                )
                .into(),
            })
            .collect()
    } else {
        serde_json::from_slice(&bytes).map_err(|error| AppError::new(error.to_string()))?
    };
    move_async_tags_last(&mut actions);
    validate(&actions)?;
    Ok(GitActions {
        revision: format!("{:x}", Sha256::digest(&bytes)),
        actions,
    })
}
fn save(path: &Path, actions: &[GitAction], revision: &str) -> AppResult<GitActions> {
    validate(actions)?;
    if read(path)?.revision != revision {
        return Err(AppError::c("git.graphChanged"));
    }
    let bytes = serde_json::to_vec(actions).map_err(|error| AppError::new(error.to_string()))?;
    if bytes.len() as u64 > defaults().limits.config_bytes {
        return Err(AppError::c("git.outputLimit"));
    }
    paths::write_atomic(path, &bytes)?;
    read(path)
}
#[tauri::command(async)]
pub fn git_actions(app: tauri::AppHandle) -> AppResult<GitActions> {
    let _lock = LOCK.lock();
    read(&path(&app)?)
}
#[tauri::command(async)]
pub fn git_save_actions(
    app: tauri::AppHandle,
    actions: Vec<GitAction>,
    revision: String,
) -> AppResult<GitActions> {
    let _lock = LOCK.lock();
    save(&path(&app)?, &actions, &revision)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn async_tags_is_the_last_builtin_action() {
        assert_eq!(defaults().defaults.last().map(|preset| preset.id.as_str()), Some("async-tags"));
        let mut saved = vec![
            GitAction { id: "async-tags".into(), name: "Edited tags".into(), command: "user command".into() },
            GitAction { id: "custom".into(), name: "Custom".into(), command: "echo custom".into() },
        ];
        move_async_tags_last(&mut saved);
        assert_eq!(saved.iter().map(|action| action.id.as_str()).collect::<Vec<_>>(), ["custom", "async-tags"]);
        assert_eq!(saved[1].name, "Edited tags");
        assert_eq!(saved[1].command, "user command");
    }
    #[test]
    fn presets_select_platform_scripts_without_overriding_saved_edits() {
        let preset = Preset {
            id: "example".into(),
            name: "Example".into(),
            windows: "windows script".into(),
            macos: "mac script".into(),
            linux: "linux script".into(),
        };
        assert_eq!(preset_command(&preset, "windows"), "windows script");
        assert_eq!(preset_command(&preset, "macos"), "mac script");
        assert_eq!(preset_command(&preset, "linux"), "linux script");
        let repo = super::super::git_test_repo::TestRepo::new();
        let file = repo.root.join("actions.json");
        let mut config = read(&file).unwrap();
        config.actions[0].name = "My reset".into();
        config.actions[0].command = "echo user script".into();
        save(&file, &config.actions, &config.revision).unwrap();
        let saved = read(&file).unwrap();
        assert_eq!(saved.actions[0].name, "My reset");
        assert_eq!(saved.actions[0].command, "echo user script");
    }
    #[test]
    fn actions_preserve_multiline_scripts_and_reject_stale_or_large_writes() {
        let repo = super::super::git_test_repo::TestRepo::new();
        let file = repo.root.join("actions.json");
        let mut config = read(&file).unwrap();
        assert_eq!(config.actions.len(), 3);
        config.actions[0].name = "My action".into();
        config.actions[0].command = "echo first\necho second\n".into();
        let saved = save(&file, &config.actions, &config.revision).unwrap();
        assert_eq!(saved.actions[0].command, "echo first\necho second\n");
        assert!(save(&file, &config.actions, &config.revision).is_err());
        config.actions[0].command = "x".repeat(defaults().limits.command_bytes + 1);
        assert!(save(&file, &config.actions, &saved.revision).is_err());
        assert!(save(&file, &[], &saved.revision)
            .unwrap()
            .actions
            .is_empty());
    }
}
