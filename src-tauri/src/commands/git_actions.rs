use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{BufReader, Read};
#[cfg(windows)]
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::error::{AppError, AppResult};
use crate::{paths, proc};

static CONFIG_LOCK: Mutex<()> = Mutex::new(());
const SCRIPT_ENV: &str = "TIDE_GIT_ACTION_SCRIPT";
const ACTIONS_CONFIG_FILE: &str = "tide-git-actions.json";
const GLOBAL_ENVIRONMENT_FILE: &str = "tide-git-action-environment-global.json";
const PROJECT_ENVIRONMENT_PREFIX: &str = "tide-git-action-environment-";
const PROJECT_KEY_ALIASES_FILE: &str = "tide-git-action-project-key-aliases.json";
/// Give cancelled readers a brief chance to drain after their process tree has been terminated.
const ACTION_OUTPUT_CLEANUP_GRACE: Duration = Duration::from_secs(2);

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitAction {
    pub id: String,
    pub name: String,
    pub command: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub show_output: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trigger: Option<GitActionTrigger>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GitActionTrigger {
    pub enabled: bool,
    pub conditions: Vec<String>,
    pub projects: Vec<String>,
    pub branches: Vec<String>,
    pub prompt_timeout_seconds: u16,
    pub auto_run: bool,
}

impl Default for GitActionTrigger {
    fn default() -> Self {
        Self {
            enabled: false,
            conditions: Vec::new(),
            projects: Vec::new(),
            branches: Vec::new(),
            prompt_timeout_seconds: 10,
            auto_run: false,
        }
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitActions {
    pub revision: String,
    pub actions: Vec<GitAction>,
    pub show_output: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredGitActions {
    #[serde(default)]
    show_output: bool,
    #[serde(default)]
    actions: Vec<GitAction>,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct ProjectKeyAliases {
    /// Legacy canonical-path key -> stable local filesystem identity key.
    path_to_project: BTreeMap<String, String>,
    /// Current legacy path key used by portable configuration export.
    current_path_by_project: BTreeMap<String, String>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitActionEnvironmentVariable {
    pub name: String,
    pub value: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitActionEnvironmentScope {
    pub revision: String,
    pub variables: Vec<GitActionEnvironmentVariable>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitActionEnvironments {
    pub project: GitActionEnvironmentScope,
    pub global: GitActionEnvironmentScope,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitActionEnvironmentProject {
    pub project_key: String,
    pub variables: Vec<GitActionEnvironmentVariable>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitActionEnvironmentTransfer {
    pub global: Vec<GitActionEnvironmentVariable>,
    pub projects: Vec<GitActionEnvironmentProject>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitActionEnvironmentProjectRevision {
    pub project_key: String,
    pub revision: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitActionEnvironmentRevisions {
    pub global_revision: String,
    pub projects: Vec<GitActionEnvironmentProjectRevision>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Limits {
    actions: usize,
    name_bytes: usize,
    command_bytes: usize,
    config_bytes: u64,
    environment_variables: usize,
    environment_projects: usize,
    environment_name_bytes: usize,
    environment_value_bytes: usize,
    environment_config_bytes: u64,
    output_bytes: usize,
    verification_tail_bytes: usize,
    run_timeout_seconds: u64,
    trigger_branches: usize,
    trigger_branch_bytes: usize,
    trigger_combinations: usize,
    trigger_prompt_seconds_min: u16,
    trigger_prompt_seconds_max: u16,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConfigLimits {
    limits: Limits,
    trigger_conditions: Vec<String>,
}

fn config_limits() -> &'static ConfigLimits {
    static DATA: std::sync::OnceLock<ConfigLimits> = std::sync::OnceLock::new();
    DATA.get_or_init(|| {
        serde_json::from_str(include_str!("../../../src/lib/gitActionLimits.json"))
            .expect("Git Actions limits")
    })
}

fn limits() -> &'static Limits {
    &config_limits().limits
}

fn config_path(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|error| AppError::new(error.to_string()))?
        .join(ACTIONS_CONFIG_FILE))
}

fn global_environment_path(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|error| AppError::new(error.to_string()))?
        .join(GLOBAL_ENVIRONMENT_FILE))
}

fn app_config_directory(app: &AppHandle) -> AppResult<PathBuf> {
    let directory = app
        .path()
        .app_config_dir()
        .map_err(|error| AppError::new(error.to_string()))?;
    std::fs::create_dir_all(&directory).map_err(|error| AppError::io(&directory, error))?;
    Ok(directory)
}

fn path_project_key(root: &Path) -> AppResult<String> {
    let canonical = paths::canon(root).map_err(|error| AppError::io(root, error))?;
    let path = canonical.to_string_lossy().replace('\\', "/");
    #[cfg(windows)]
    let path = path.to_lowercase();
    Ok(format!("path-{:x}", Sha256::digest(path.as_bytes())))
}

fn project_key(root: &Path) -> AppResult<String> {
    let canonical = paths::canon(root).map_err(|error| AppError::io(root, error))?;
    let metadata = std::fs::metadata(&canonical).map_err(|error| AppError::io(&canonical, error))?;
    if !metadata.is_dir() {
        return Err(AppError::c("git.invalidQuery"));
    }
    let identity = project_file_identity(&canonical, &metadata)?;
    let mut digest = Sha256::new();
    digest.update(b"tide-git-action-project\0");
    digest.update(identity);
    Ok(format!("project-{:x}", digest.finalize()))
}

#[cfg(unix)]
fn project_file_identity(
    _root: &Path,
    metadata: &std::fs::Metadata,
) -> AppResult<Vec<u8>> {
    use std::os::unix::fs::MetadataExt;
    use std::time::UNIX_EPOCH;

    let mut identity = b"unix\0".to_vec();
    identity.extend_from_slice(&metadata.dev().to_le_bytes());
    identity.extend_from_slice(&metadata.ino().to_le_bytes());
    // Birth time protects against most inode reuse while remaining stable across a rename.
    if let Ok(created) = metadata.created() {
        if let Ok(created) = created.duration_since(UNIX_EPOCH) {
            identity.extend_from_slice(&created.as_secs().to_le_bytes());
            identity.extend_from_slice(&created.subsec_nanos().to_le_bytes());
        }
    }
    Ok(identity)
}

#[cfg(windows)]
fn project_file_identity(root: &Path, _metadata: &std::fs::Metadata) -> AppResult<Vec<u8>> {
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::Storage::FileSystem::{
        CreateFileW, GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
        FILE_FLAG_BACKUP_SEMANTICS, FILE_READ_ATTRIBUTES, FILE_SHARE_DELETE, FILE_SHARE_READ,
        FILE_SHARE_WRITE, OPEN_EXISTING,
    };

    let wide_path = root
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect::<Vec<_>>();
    let handle = unsafe {
        CreateFileW(
            wide_path.as_ptr(),
            FILE_READ_ATTRIBUTES,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            ptr::null(),
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS,
            ptr::null_mut(),
        )
    };
    if handle == INVALID_HANDLE_VALUE {
        return Err(AppError::io(root, std::io::Error::last_os_error()));
    }
    let mut information = BY_HANDLE_FILE_INFORMATION::default();
    let succeeded = unsafe { GetFileInformationByHandle(handle, &mut information) } != 0;
    let error = (!succeeded).then(std::io::Error::last_os_error);
    unsafe { CloseHandle(handle) };
    if let Some(error) = error {
        return Err(AppError::io(root, error));
    }

    let mut identity = b"windows\0".to_vec();
    identity.extend_from_slice(&information.dwVolumeSerialNumber.to_le_bytes());
    identity.extend_from_slice(&information.nFileIndexHigh.to_le_bytes());
    identity.extend_from_slice(&information.nFileIndexLow.to_le_bytes());
    identity.extend_from_slice(&information.ftCreationTime.dwHighDateTime.to_le_bytes());
    identity.extend_from_slice(&information.ftCreationTime.dwLowDateTime.to_le_bytes());
    Ok(identity)
}

#[cfg(not(any(unix, windows)))]
fn project_file_identity(root: &Path, _metadata: &std::fs::Metadata) -> AppResult<Vec<u8>> {
    Ok(root.to_string_lossy().replace('\\', "/").into_bytes())
}

fn valid_key_digest(key: &str, prefix: &str) -> bool {
    let Some(digest) = key.strip_prefix(prefix) else {
        return false;
    };
    digest.len() == 64
        && digest
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn valid_path_project_key(key: &str) -> bool {
    valid_key_digest(key, "path-")
}

fn valid_stable_project_key(key: &str) -> bool {
    valid_key_digest(key, "project-")
}

fn valid_project_key(key: &str) -> bool {
    valid_path_project_key(key) || valid_stable_project_key(key)
}

fn project_environment_path_for_key(app: &AppHandle, key: &str) -> AppResult<PathBuf> {
    project_environment_path_in(&app_config_directory(app)?, key)
}

fn project_environment_path_in(directory: &Path, key: &str) -> AppResult<PathBuf> {
    if !valid_project_key(key) {
        return Err(AppError::c("git.actionEnvironmentInvalid"));
    }
    Ok(directory.join(format!("{PROJECT_ENVIRONMENT_PREFIX}{key}.json")))
}

fn project_environment_path(app: &AppHandle, root: &Path) -> AppResult<PathBuf> {
    project_environment_path_for_key(app, &project_key(root)?)
}

fn project_environment_files(app: &AppHandle) -> AppResult<Vec<(String, PathBuf)>> {
    const PREFIX: &str = PROJECT_ENVIRONMENT_PREFIX;
    const SUFFIX: &str = ".json";
    let directory = app
        .path()
        .app_config_dir()
        .map_err(|error| AppError::new(error.to_string()))?;
    let entries = match std::fs::read_dir(&directory) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(error) => return Err(AppError::io(&directory, error)),
    };
    let mut files = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|error| AppError::io(&directory, error))?;
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        let Some(key) = name
            .strip_prefix(PREFIX)
            .and_then(|name| name.strip_suffix(SUFFIX))
        else {
            continue;
        };
        if valid_project_key(key) {
            files.push((key.to_owned(), entry.path()));
            if files.len() > limits().environment_projects {
                return Err(AppError::c("git.actionEnvironmentLimit"));
            }
        }
    }
    files.sort_by(|left, right| left.0.cmp(&right.0));
    Ok(files)
}

fn read_project_key_aliases(directory: &Path) -> AppResult<ProjectKeyAliases> {
    let path = directory.join(PROJECT_KEY_ALIASES_FILE);
    let bytes = read_config_bytes(&path, limits().environment_config_bytes)?;
    let aliases: ProjectKeyAliases = if bytes.is_empty() {
        ProjectKeyAliases::default()
    } else {
        serde_json::from_slice(&bytes).map_err(|_| AppError::c("git.actionEnvironmentInvalid"))?
    };
    if aliases.path_to_project.iter().any(|(path_key, project_key)| {
        !valid_path_project_key(path_key) || !valid_stable_project_key(project_key)
    }) || aliases
        .current_path_by_project
        .iter()
        .any(|(project_key, path_key)| {
            !valid_stable_project_key(project_key)
                || !valid_path_project_key(path_key)
                || aliases.path_to_project.get(path_key) != Some(project_key)
        })
    {
        return Err(AppError::c("git.actionEnvironmentInvalid"));
    }
    Ok(aliases)
}

fn write_project_key_aliases(directory: &Path, aliases: &ProjectKeyAliases) -> AppResult<()> {
    let bytes = serde_json::to_vec(aliases)
        .map_err(|_| AppError::c("git.actionEnvironmentInvalid"))?;
    if bytes.len() as u64 > limits().environment_config_bytes {
        return Err(AppError::c("git.actionEnvironmentLimit"));
    }
    paths::write_atomic(&directory.join(PROJECT_KEY_ALIASES_FILE), &bytes)?;
    Ok(())
}

fn resolve_project_key_alias(aliases: &ProjectKeyAliases, key: &str) -> String {
    aliases
        .path_to_project
        .get(key)
        .cloned()
        .unwrap_or_else(|| key.to_owned())
}

fn portable_project_key(aliases: &ProjectKeyAliases, key: &str) -> String {
    aliases
        .current_path_by_project
        .get(key)
        .cloned()
        .unwrap_or_else(|| key.to_owned())
}

fn migrate_project_environment_key(
    directory: &Path,
    path_key: &str,
    project_key: &str,
) -> AppResult<()> {
    let path = project_environment_path_in(directory, path_key)?;
    let target = project_environment_path_in(directory, project_key)?;
    match std::fs::symlink_metadata(&path) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(AppError::io(&path, error)),
        Ok(_) => {
            // Read first so malformed files and symlinks are reported without moving them.
            read_environment(&path)?;
        }
    }
    match std::fs::symlink_metadata(&target) {
        Ok(_) => {
            // Keep the old file intact if both identities already have data; never overwrite either.
            read_environment(&target)?;
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            std::fs::rename(&path, &target).map_err(|error| AppError::io(&target, error))?;
        }
        Err(error) => return Err(AppError::io(&target, error)),
    }
    Ok(())
}

fn migrate_action_project_key(path: &Path, path_key: &str, project_key: &str) -> AppResult<()> {
    let mut config = read_actions(path)?;
    let mut changed = false;
    for action in &mut config.actions {
        let Some(trigger) = &mut action.trigger else {
            continue;
        };
        let mut seen = HashSet::new();
        let mut projects = Vec::with_capacity(trigger.projects.len());
        for key in trigger.projects.drain(..) {
            let key = if key == path_key {
                changed = true;
                project_key.to_owned()
            } else {
                key
            };
            if !seen.insert(key.clone()) {
                changed = true;
                continue;
            }
            projects.push(key);
        }
        trigger.projects = projects;
    }
    if !changed {
        return Ok(());
    }
    let bytes = serde_json::to_vec(&serde_json::json!({
        "actions": config.actions,
        "showOutput": config.show_output,
    }))
    .map_err(|_| AppError::c("git.actionInvalid"))?;
    if bytes.len() as u64 > limits().config_bytes {
        return Err(AppError::c("git.actionLimit"));
    }
    paths::write_atomic(path, &bytes)?;
    Ok(())
}

fn normalize_action_project_aliases(
    actions: &mut [GitAction],
    aliases: &ProjectKeyAliases,
) -> bool {
    let mut changed = false;
    for action in actions {
        let Some(trigger) = &mut action.trigger else {
            continue;
        };
        let mut seen = HashSet::new();
        let mut projects = Vec::with_capacity(trigger.projects.len());
        for key in trigger.projects.drain(..) {
            let resolved = resolve_project_key_alias(aliases, &key);
            changed |= resolved != key;
            if !seen.insert(resolved.clone()) {
                changed = true;
                continue;
            }
            projects.push(resolved);
        }
        trigger.projects = projects;
    }
    changed
}

fn portable_action_project_keys(
    actions: &mut [GitAction],
    aliases: &ProjectKeyAliases,
) {
    for action in actions {
        let Some(trigger) = &mut action.trigger else {
            continue;
        };
        let mut seen = HashSet::new();
        let mut projects = Vec::with_capacity(trigger.projects.len());
        for key in trigger.projects.drain(..) {
            let portable = portable_project_key(aliases, &key);
            if seen.insert(portable.clone()) {
                projects.push(portable);
            }
        }
        trigger.projects = projects;
    }
}

fn migrate_project_settings(directory: &Path, root: &Path) -> AppResult<String> {
    let project_key = project_key(root)?;
    let path_key = path_project_key(root)?;
    if path_key == project_key {
        return Ok(project_key);
    }

    migrate_project_environment_key(directory, &path_key, &project_key)?;
    migrate_action_project_key(
        &directory.join(ACTIONS_CONFIG_FILE),
        &path_key,
        &project_key,
    )?;

    let mut aliases = read_project_key_aliases(directory)?;
    aliases
        .current_path_by_project
        .retain(|old_project_key, old_path_key| {
            old_path_key.as_str() != path_key.as_str()
                || old_project_key.as_str() == project_key.as_str()
        });
    let previous = aliases.path_to_project.insert(path_key.clone(), project_key.clone());
    let current = aliases
        .current_path_by_project
        .insert(project_key.clone(), path_key.clone());
    if previous.as_deref() != Some(project_key.as_str())
        || current.as_deref() != Some(path_key.as_str())
    {
        write_project_key_aliases(directory, &aliases)?;
    }
    Ok(project_key)
}

fn read_config_bytes(path: &Path, max_bytes: u64) -> AppResult<Vec<u8>> {
    match std::fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() => Err(AppError::c("fs.symlinkUnsupported")),
        Ok(meta) if !meta.is_file() => Err(AppError::c("git.invalidQuery")),
        Ok(meta) if meta.len() > max_bytes => Err(AppError::c("git.outputLimit")),
        Ok(_) => {
            let mut bytes = Vec::new();
            std::fs::File::open(path)?
                .take(max_bytes + 1)
                .read_to_end(&mut bytes)?;
            if bytes.len() as u64 > max_bytes {
                return Err(AppError::c("git.outputLimit"));
            }
            Ok(bytes)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(error) => Err(AppError::io(path, error)),
    }
}

fn revision(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn validate_actions(actions: &[GitAction]) -> AppResult<()> {
    let limits = limits();
    let mut ids = HashSet::new();
    let mut trigger_combinations = HashSet::new();
    if actions.len() > limits.actions {
        return Err(AppError::c("git.actionLimit"));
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
            return Err(AppError::c("git.actionInvalid"));
        }
        if action.name.len() > limits.name_bytes || action.command.len() > limits.command_bytes {
            return Err(AppError::c("git.actionLimit"));
        }
        if action.title_color.as_deref().is_some_and(|color| {
            !matches!(color, "default" | "accent" | "success" | "warning" | "danger")
        }) {
            return Err(AppError::c("git.actionInvalid"));
        }
        if let Some(trigger) = &action.trigger {
            let allowed_conditions = &config_limits().trigger_conditions;
            if trigger.conditions.len() > allowed_conditions.len()
                || trigger.projects.len() > limits.environment_projects
                || trigger.branches.len() > limits.trigger_branches
                || trigger.prompt_timeout_seconds < limits.trigger_prompt_seconds_min
                || trigger.prompt_timeout_seconds > limits.trigger_prompt_seconds_max
            {
                return Err(AppError::c("git.actionInvalid"));
            }
            let mut conditions = HashSet::new();
            if trigger.conditions.iter().any(|condition| {
                !allowed_conditions.iter().any(|allowed| allowed == condition)
                    || !conditions.insert(condition.as_str())
            }) {
                return Err(AppError::c("git.actionInvalid"));
            }
            let mut projects = HashSet::new();
            if trigger.projects.iter().any(|project| {
                !valid_project_key(project) || !projects.insert(project.as_str())
            }) {
                return Err(AppError::c("git.actionInvalid"));
            }
            let mut branches = HashSet::new();
            if trigger.branches.iter().any(|branch| {
                !valid_trigger_branch(branch, limits.trigger_branch_bytes)
                    || !branches.insert(branch.as_str())
            }) {
                return Err(AppError::c("git.actionInvalid"));
            }
            let combinations = trigger
                .conditions
                .len()
                .saturating_mul(trigger.projects.len())
                .saturating_mul(trigger.branches.len());
            if combinations > limits.trigger_combinations
                || (trigger.enabled
                    && (trigger.conditions.is_empty()
                        || trigger.projects.is_empty()
                        || trigger.branches.is_empty()))
            {
                return Err(AppError::c("git.actionInvalid"));
            }
            if trigger.enabled {
                for project in &trigger.projects {
                    for condition in &trigger.conditions {
                        for branch in &trigger.branches {
                            if !trigger_combinations.insert((
                                project.as_str(),
                                condition.as_str(),
                                branch.as_str(),
                            )) {
                                return Err(AppError::c("git.actionInvalid"));
                            }
                        }
                    }
                }
            }
        }
    }
    Ok(())
}

fn valid_trigger_branch(branch: &str, max_bytes: usize) -> bool {
    !branch.is_empty()
        && branch.len() <= max_bytes
        && branch.trim() == branch
        && !branch.chars().any(|character| {
            character.is_control() || character == ' ' || "~^:?*[\\\\".contains(character)
        })
}

fn read_actions(path: &Path) -> AppResult<GitActions> {
    let bytes = read_config_bytes(path, limits().config_bytes)?;
    let (actions, show_output) = if bytes.is_empty() {
        (Vec::new(), false)
    } else {
        let value: serde_json::Value =
            serde_json::from_slice(&bytes).map_err(|_| AppError::c("git.actionInvalid"))?;
        if value.is_array() {
            (
                serde_json::from_value(value).map_err(|_| AppError::c("git.actionInvalid"))?,
                false,
            )
        } else {
            let stored: StoredGitActions =
                serde_json::from_value(value).map_err(|_| AppError::c("git.actionInvalid"))?;
            (stored.actions, stored.show_output)
        }
    };
    validate_actions(&actions)?;
    Ok(GitActions {
        revision: revision(&bytes),
        actions,
        show_output,
    })
}

fn save_actions(
    path: &Path,
    actions: &[GitAction],
    show_output: bool,
    expected_revision: &str,
) -> AppResult<GitActions> {
    validate_actions(actions)?;
    if read_actions(path)?.revision != expected_revision {
        return Err(AppError::c("git.actionConfigChanged"));
    }
    let bytes = serde_json::to_vec(&serde_json::json!({
        "actions": actions,
        "showOutput": show_output,
    }))
    .map_err(|_| AppError::c("git.actionInvalid"))?;
    if bytes.len() as u64 > limits().config_bytes {
        return Err(AppError::c("git.actionLimit"));
    }
    paths::write_atomic(path, &bytes)?;
    read_actions(path)
}

fn validate_environment_variables(variables: &[GitActionEnvironmentVariable]) -> AppResult<()> {
    let limits = limits();
    if variables.len() > limits.environment_variables {
        return Err(AppError::c("git.actionEnvironmentLimit"));
    }
    let mut names = HashSet::new();
    for variable in variables {
        let mut chars = variable.name.bytes();
        let valid_start = chars
            .next()
            .is_some_and(|byte| byte.is_ascii_alphabetic() || byte == b'_');
        if !valid_start
            || !chars.all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
            || variable.name.len() > limits.environment_name_bytes
            || variable.value.len() > limits.environment_value_bytes
            || variable.value.contains('\0')
            || variable.name.eq_ignore_ascii_case(SCRIPT_ENV)
            || !names.insert(variable.name.to_ascii_lowercase())
        {
            return Err(AppError::c("git.actionEnvironmentInvalid"));
        }
    }
    Ok(())
}

fn read_environment(path: &Path) -> AppResult<GitActionEnvironmentScope> {
    let bytes = read_config_bytes(path, limits().environment_config_bytes)?;
    let variables: Vec<GitActionEnvironmentVariable> = if bytes.is_empty() {
        Vec::new()
    } else {
        serde_json::from_slice(&bytes).map_err(|_| AppError::c("git.actionEnvironmentInvalid"))?
    };
    validate_environment_variables(&variables)?;
    Ok(GitActionEnvironmentScope {
        revision: revision(&bytes),
        variables,
    })
}

fn validate_scope_pair(
    project: &[GitActionEnvironmentVariable],
    global: &[GitActionEnvironmentVariable],
) -> AppResult<()> {
    for local in project {
        if global.iter().any(|shared| {
            shared.name.eq_ignore_ascii_case(&local.name) && shared.name != local.name
        }) {
            return Err(AppError::c("git.actionEnvironmentInvalid"));
        }
    }
    Ok(())
}

fn validate_transfer(transfer: &GitActionEnvironmentTransfer) -> AppResult<()> {
    validate_environment_variables(&transfer.global)?;
    if transfer.projects.len() > limits().environment_projects {
        return Err(AppError::c("git.actionEnvironmentLimit"));
    }
    let mut keys = HashSet::new();
    for project in &transfer.projects {
        if !valid_project_key(&project.project_key) || !keys.insert(project.project_key.as_str()) {
            return Err(AppError::c("git.actionEnvironmentInvalid"));
        }
        validate_environment_variables(&project.variables)?;
        validate_scope_pair(&project.variables, &transfer.global)?;
    }
    Ok(())
}

fn validate_revisions(revisions: &GitActionEnvironmentRevisions) -> AppResult<()> {
    let valid_revision = |value: &str| {
        value.len() == 64
            && value
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    };
    if !valid_revision(&revisions.global_revision)
        || revisions.projects.len() > limits().environment_projects
    {
        return Err(AppError::c("git.actionEnvironmentInvalid"));
    }
    let mut keys = HashSet::new();
    for project in &revisions.projects {
        if !valid_project_key(&project.project_key)
            || !valid_revision(&project.revision)
            || !keys.insert(project.project_key.as_str())
        {
            return Err(AppError::c("git.actionEnvironmentInvalid"));
        }
    }
    Ok(())
}

fn read_environments(app: &AppHandle, root: &Path) -> AppResult<GitActionEnvironments> {
    let global = read_environment(&global_environment_path(app)?)?;
    let project = read_environment(&project_environment_path(app, root)?)?;
    validate_scope_pair(&project.variables, &global.variables)?;
    Ok(GitActionEnvironments { project, global })
}

fn save_environment(
    path: &Path,
    variables: &[GitActionEnvironmentVariable],
    expected_revision: &str,
) -> AppResult<()> {
    validate_environment_variables(variables)?;
    if read_environment(path)?.revision != expected_revision {
        return Err(AppError::c("git.actionEnvironmentChanged"));
    }
    let bytes = serde_json::to_vec(variables).map_err(|_| AppError::c("git.actionEnvironmentInvalid"))?;
    if bytes.len() as u64 > limits().environment_config_bytes {
        return Err(AppError::c("git.actionEnvironmentLimit"));
    }
    paths::write_atomic(path, &bytes)?;
    Ok(())
}

fn effective_environment(app: &AppHandle, root: &Path) -> AppResult<BTreeMap<String, String>> {
    let _lock = CONFIG_LOCK.lock();
    migrate_project_settings(&app_config_directory(app)?, root)?;
    let environments = read_environments(app, root)?;
    let mut merged = BTreeMap::new();
    for variable in environments.global.variables {
        merged.insert(variable.name, variable.value);
    }
    for variable in environments.project.variables {
        merged.insert(variable.name, variable.value);
    }
    Ok(merged)
}

#[tauri::command(async)]
pub fn git_actions(app: AppHandle) -> AppResult<GitActions> {
    let _lock = CONFIG_LOCK.lock();
    read_actions(&config_path(&app)?)
}

#[tauri::command(async)]
pub fn git_actions_export(app: AppHandle) -> AppResult<GitActions> {
    let _lock = CONFIG_LOCK.lock();
    let directory = app_config_directory(&app)?;
    let aliases = read_project_key_aliases(&directory)?;
    let mut actions = read_actions(&config_path(&app)?)?;
    portable_action_project_keys(&mut actions.actions, &aliases);
    Ok(actions)
}

#[tauri::command(async)]
pub fn git_action_project_key(
    app: AppHandle,
    window: tauri::Window,
    state: State<'_, crate::state::AppState>,
    root: String,
) -> AppResult<String> {
    let root = state.authorize_window(window.label(), &root)?;
    super::git::require_work_repo(&root.to_string_lossy())?;
    let _lock = CONFIG_LOCK.lock();
    migrate_project_settings(&app_config_directory(&app)?, &root)
}

#[tauri::command(async)]
pub fn git_save_actions(
    app: AppHandle,
    mut actions: Vec<GitAction>,
    show_output: bool,
    revision: String,
) -> AppResult<GitActions> {
    let _lock = CONFIG_LOCK.lock();
    let aliases = read_project_key_aliases(&app_config_directory(&app)?)?;
    normalize_action_project_aliases(&mut actions, &aliases);
    save_actions(&config_path(&app)?, &actions, show_output, &revision)
}

#[tauri::command(async)]
pub fn git_action_environments(
    app: AppHandle,
    window: tauri::Window,
    state: State<'_, crate::state::AppState>,
    root: String,
) -> AppResult<GitActionEnvironments> {
    let root = state.authorize_window(window.label(), &root)?;
    super::git::require_work_repo(&root.to_string_lossy())?;
    let _lock = CONFIG_LOCK.lock();
    migrate_project_settings(&app_config_directory(&app)?, &root)?;
    read_environments(&app, &root)
}

#[tauri::command(async)]
pub fn git_save_action_environment_variables(
    app: AppHandle,
    window: tauri::Window,
    state: State<'_, crate::state::AppState>,
    root: String,
    scope: String,
    variables: Vec<GitActionEnvironmentVariable>,
    expected_revision: String,
) -> AppResult<GitActionEnvironments> {
    let root = state.authorize_window(window.label(), &root)?;
    super::git::require_work_repo(&root.to_string_lossy())?;
    let _lock = CONFIG_LOCK.lock();
    migrate_project_settings(&app_config_directory(&app)?, &root)?;
    let path = match scope.as_str() {
        "project" => project_environment_path(&app, &root)?,
        "global" => global_environment_path(&app)?,
        _ => return Err(AppError::c("git.actionEnvironmentInvalid")),
    };
    save_environment(&path, &variables, &expected_revision)?;
    read_environments(&app, &root)
}

#[tauri::command(async)]
pub fn git_action_environments_export(app: AppHandle) -> AppResult<GitActionEnvironmentTransfer> {
    let _lock = CONFIG_LOCK.lock();
    let global = read_environment(&global_environment_path(&app)?)?;
    let aliases = read_project_key_aliases(&app_config_directory(&app)?)?;
    let mut transfer = GitActionEnvironmentTransfer {
        global: global.variables,
        projects: Vec::new(),
    };
    let mut exported = BTreeMap::new();
    for (key, path) in project_environment_files(&app)? {
        let stored_key = resolve_project_key_alias(&aliases, &key);
        if key != stored_key {
            let current_path = project_environment_path_for_key(&app, &stored_key)?;
            match std::fs::symlink_metadata(&current_path) {
                Ok(_) => continue,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(AppError::io(&current_path, error)),
            }
        }
        let portable_key = portable_project_key(&aliases, &stored_key);
        if exported.contains_key(&portable_key) {
            continue;
        }
        let environment = read_environment(&path)?;
        validate_scope_pair(&environment.variables, &transfer.global)?;
        exported.insert(portable_key, environment.variables);
    }
    transfer.projects = exported
        .into_iter()
        .map(|(project_key, variables)| GitActionEnvironmentProject {
            project_key,
            variables,
        })
        .collect();
    let bytes = serde_json::to_vec(&transfer)
        .map_err(|_| AppError::c("git.actionEnvironmentInvalid"))?;
    if bytes.len() as u64 > limits().environment_config_bytes {
        return Err(AppError::c("git.actionEnvironmentLimit"));
    }
    Ok(transfer)
}

#[tauri::command(async)]
pub fn git_action_environment_revisions(
    app: AppHandle,
    project_keys: Vec<String>,
) -> AppResult<GitActionEnvironmentRevisions> {
    if project_keys.len() > limits().environment_projects {
        return Err(AppError::c("git.actionEnvironmentLimit"));
    }
    let mut unique = HashSet::new();
    if project_keys
        .iter()
        .any(|key| !valid_project_key(key) || !unique.insert(key.as_str()))
    {
        return Err(AppError::c("git.actionEnvironmentInvalid"));
    }
    let _lock = CONFIG_LOCK.lock();
    let aliases = read_project_key_aliases(&app_config_directory(&app)?)?;
    let global_revision = read_environment(&global_environment_path(&app)?)?.revision;
    let mut stored_keys = HashSet::new();
    let projects = project_keys
        .iter()
        .map(|key| {
            let stored_key = resolve_project_key_alias(&aliases, key);
            if !stored_keys.insert(stored_key.clone()) {
                return Err(AppError::c("git.actionEnvironmentInvalid"));
            }
            Ok(GitActionEnvironmentProjectRevision {
                project_key: key.clone(),
                revision: read_environment(
                    &project_environment_path_for_key(&app, &stored_key)?,
                )?
                .revision,
            })
        })
        .collect::<AppResult<Vec<_>>>()?;
    Ok(GitActionEnvironmentRevisions { global_revision, projects })
}

#[tauri::command(async)]
pub fn git_import_action_environments(
    app: AppHandle,
    transfer: GitActionEnvironmentTransfer,
    revisions: GitActionEnvironmentRevisions,
) -> AppResult<GitActionEnvironmentRevisions> {
    validate_transfer(&transfer)?;
    validate_revisions(&revisions)?;
    let expected: BTreeMap<_, _> = revisions
        .projects
        .iter()
        .map(|project| (project.project_key.as_str(), project.revision.as_str()))
        .collect();
    if expected.len() != transfer.projects.len()
        || transfer.projects.iter().any(|project| !expected.contains_key(project.project_key.as_str()))
    {
        return Err(AppError::c("git.actionEnvironmentInvalid"));
    }

    let _lock = CONFIG_LOCK.lock();
    let aliases = read_project_key_aliases(&app_config_directory(&app)?)?;
    let global_path = global_environment_path(&app)?;
    let current_global = read_environment(&global_path)?;
    if current_global.revision != revisions.global_revision {
        return Err(AppError::c("git.actionEnvironmentChanged"));
    }
    let mut existing_projects = BTreeMap::<String, (u8, Vec<GitActionEnvironmentVariable>)>::new();
    for (key, path) in project_environment_files(&app)? {
        let stored_key = resolve_project_key_alias(&aliases, &key);
        let priority = if key == stored_key {
            2
        } else if aliases.current_path_by_project.get(&stored_key) == Some(&key) {
            1
        } else {
            0
        };
        let current = existing_projects.get(&stored_key).map(|(priority, _)| *priority);
        if current.map_or(true, |current| priority > current) {
            existing_projects.insert(stored_key, (priority, read_environment(&path)?.variables));
        }
    }
    let mut all_projects: BTreeMap<_, _> = existing_projects
        .into_iter()
        .map(|(key, (_, variables))| (key, variables))
        .collect();
    let mut stored_project_keys = HashSet::new();
    for project in &transfer.projects {
        let stored_key = resolve_project_key_alias(&aliases, &project.project_key);
        if !stored_project_keys.insert(stored_key.clone()) {
            return Err(AppError::c("git.actionEnvironmentInvalid"));
        }
        let path = project_environment_path_for_key(&app, &stored_key)?;
        let current = read_environment(&path)?;
        if Some(current.revision.as_str()) != expected.get(project.project_key.as_str()).copied() {
            return Err(AppError::c("git.actionEnvironmentChanged"));
        }
        all_projects.insert(stored_key, project.variables.clone());
    }
    if all_projects.len() > limits().environment_projects {
        return Err(AppError::c("git.actionEnvironmentLimit"));
    }
    for variables in all_projects.values() {
        validate_scope_pair(variables, &transfer.global)?;
    }

    save_environment(&global_path, &transfer.global, &revisions.global_revision)?;
    for project in &transfer.projects {
        let stored_key = resolve_project_key_alias(&aliases, &project.project_key);
        let revision = expected
            .get(project.project_key.as_str())
            .copied()
            .ok_or_else(|| AppError::c("git.actionEnvironmentInvalid"))?;
        save_environment(
            &project_environment_path_for_key(&app, &stored_key)?,
            &project.variables,
            revision,
        )?;
    }
    let global_revision = read_environment(&global_path)?.revision;
    let projects = transfer.projects.iter().map(|project| {
        let stored_key = resolve_project_key_alias(&aliases, &project.project_key);
        Ok(GitActionEnvironmentProjectRevision {
            project_key: project.project_key.clone(),
            revision: read_environment(&project_environment_path_for_key(&app, &stored_key)?)?.revision,
        })
    }).collect::<AppResult<Vec<_>>>()?;
    Ok(GitActionEnvironmentRevisions { global_revision, projects })
}

struct ActionScript(PathBuf);

impl Drop for ActionScript {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

pub struct GitActionProcess {
    child: Mutex<Child>,
    pub owner: String,
    cancelled: AtomicBool,
    terminating: AtomicBool,
    #[cfg(windows)]
    job: Mutex<Option<ActionProcessJob>>,
    _script: Option<ActionScript>,
}

impl GitActionProcess {
    fn stop(&self) {
        self.cancelled.store(true, Ordering::Release);
        self.terminate_processes();
    }

    fn timeout(&self) {
        self.terminate_processes();
    }

    fn release_job(&self) {
        #[cfg(windows)]
        if let Some(mut job) = self.job.lock().take() {
            if !job.disarm() {
                // Keep the handle open if it cannot be disarmed; closing it would kill a script's
                // intentionally detached child after the shell has completed successfully.
                std::mem::forget(job);
            }
        }
    }

    fn terminate_processes(&self) {
        if self.terminating.swap(true, Ordering::AcqRel) {
            return;
        }
        let mut child = self.child.lock();
        kill_process_tree(&mut child);
        drop(child);
        #[cfg(windows)]
        self.job.lock().take();
    }
}

impl Drop for GitActionProcess {
    fn drop(&mut self) {
        let exited = matches!(self.child.lock().try_wait(), Ok(Some(_)));
        if exited && !self.terminating.load(Ordering::Acquire) {
            self.release_job();
        } else {
            self.terminate_processes();
        }
    }
}

#[cfg(windows)]
struct ActionProcessJob(usize);

#[cfg(windows)]
impl ActionProcessJob {
    fn assign(child: &Child) -> std::io::Result<Self> {
        use std::ffi::c_void;
        use std::mem::size_of;
        use std::ptr;
        use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
        use windows_sys::Win32::System::JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, SetInformationJobObject,
            JobObjectExtendedLimitInformation, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        };
        use windows_sys::Win32::System::Threading::{
            OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE,
        };

        let job = unsafe { CreateJobObjectW(ptr::null(), ptr::null()) };
        if job.is_null() {
            return Err(std::io::Error::last_os_error());
        }
        let mut information = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        information.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let configured = unsafe {
            SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &information as *const _ as *const c_void,
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
        } != 0;
        if !configured {
            let error = std::io::Error::last_os_error();
            unsafe { CloseHandle(job) };
            return Err(error);
        }
        let process: HANDLE = unsafe {
            OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, child.id())
        };
        if process.is_null() {
            let error = std::io::Error::last_os_error();
            unsafe { CloseHandle(job) };
            return Err(error);
        }
        let assigned = unsafe { AssignProcessToJobObject(job, process) } != 0;
        let error = (!assigned).then(std::io::Error::last_os_error);
        unsafe { CloseHandle(process) };
        if let Some(error) = error {
            unsafe { CloseHandle(job) };
            return Err(error);
        }
        Ok(Self(job as usize))
    }

    fn disarm(&mut self) -> bool {
        use std::ffi::c_void;
        use std::mem::size_of;
        use windows_sys::Win32::System::JobObjects::{
            SetInformationJobObject, JobObjectExtendedLimitInformation,
            JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        };

        let information = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        let configured = unsafe {
            SetInformationJobObject(
                self.0 as windows_sys::Win32::Foundation::HANDLE,
                JobObjectExtendedLimitInformation,
                &information as *const _ as *const c_void,
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
        };
        configured != 0
    }
}

#[cfg(windows)]
impl Drop for ActionProcessJob {
    fn drop(&mut self) {
        use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
        unsafe { CloseHandle(self.0 as HANDLE) };
    }
}

pub(crate) fn kill_process_tree(child: &mut Child) {
    let pid = child.id();
    #[cfg(unix)]
    unsafe {
        libc::kill(-(pid as i32), libc::SIGKILL);
    }
    #[cfg(windows)]
    {
        let _ = proc::command("taskkill")
            .args(["/T", "/F", "/PID", &pid.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ActionOutputEvent {
    execution_id: String,
    data: String,
    truncated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitActionRunResult {
    pub success: bool,
    pub exit_code: Option<i32>,
    pub stopped: bool,
    pub timed_out: bool,
}

fn emit_output(
    app: &AppHandle,
    owner: &str,
    execution_id: &str,
    data: String,
    budget: &Mutex<(usize, bool)>,
) {
    if data.is_empty() {
        return;
    }
    let max = limits().output_bytes;
    let (accepted, truncated_notice) = {
        let mut state = budget.lock();
        let room = max.saturating_sub(state.0);
        let mut end = room.min(data.len());
        while !data.is_char_boundary(end) {
            end = end.saturating_sub(1);
        }
        state.0 += end;
        let notice = end < data.len() && !state.1;
        if notice {
            state.1 = true;
        }
        (data[..end].to_string(), notice)
    };
    if !accepted.is_empty() {
        let _ = app.emit_to(
            owner,
            "git:action-output",
            ActionOutputEvent {
                execution_id: execution_id.to_owned(),
                data: accepted,
                truncated: false,
            },
        );
    }
    if truncated_notice {
        let _ = app.emit_to(
            owner,
            "git:action-output",
            ActionOutputEvent {
                execution_id: execution_id.to_owned(),
                data: String::new(),
                truncated: true,
            },
        );
    }
}

fn read_output(
    reader: impl Read + Send + 'static,
    app: AppHandle,
    owner: String,
    execution_id: String,
    budget: Arc<Mutex<(usize, bool)>>,
) -> JoinHandle<()> {
    std::thread::spawn(move || {
        let mut reader = BufReader::new(reader);
        let mut buffer = [0_u8; 8192];
        let mut pending = Vec::new();
        loop {
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(size) => pending.extend_from_slice(&buffer[..size]),
                Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
            loop {
                match std::str::from_utf8(&pending) {
                    Ok(text) => {
                        emit_output(&app, &owner, &execution_id, text.to_owned(), &budget);
                        pending.clear();
                        break;
                    }
                    Err(error) => {
                        let valid = error.valid_up_to();
                        if valid > 0 {
                            emit_output(
                                &app,
                                &owner,
                                &execution_id,
                                String::from_utf8_lossy(&pending[..valid]).into_owned(),
                                &budget,
                            );
                            pending.drain(..valid);
                        }
                        match error.error_len() {
                            Some(size) => {
                                emit_output(&app, &owner, &execution_id, "�".to_owned(), &budget);
                                pending.drain(..size);
                            }
                            None => break,
                        }
                    }
                }
            }
        }
        if !pending.is_empty() {
            emit_output(
                &app,
                &owner,
                &execution_id,
                String::from_utf8_lossy(&pending).into_owned(),
                &budget,
            );
        }
    })
}

fn prepare_shell_command(command: &str, root: &Path) -> AppResult<(Command, Option<ActionScript>)> {
    #[cfg(windows)]
    if command.contains(['\n', '\r']) {
        use std::os::windows::process::CommandExt;
        let path = std::env::temp_dir().join(format!("tide-action-{}.cmd", uuid::Uuid::new_v4()));
        let script = ActionScript(path.clone());
        let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&path)?;
        file.write_all(
            format!("@echo off\r\nchcp 65001 >nul\r\n{}\r\n", command.replace("\r\n", "\n").replace('\n', "\r\n")).as_bytes(),
        )?;
        file.sync_all()?;
        let mut process = proc::command("cmd.exe");
        process
            .args(["/D", "/S", "/C"])
            .raw_arg(format!("\"\"%{SCRIPT_ENV}%\"\""))
            .env(SCRIPT_ENV, &path)
            .current_dir(root);
        return Ok((process, Some(script)));
    }
    Ok((shell_command(command, root), None))
}

pub(crate) fn shell_command(command: &str, root: &Path) -> Command {
    #[cfg(windows)]
    let mut process = {
        let mut process = proc::command("cmd.exe");
        process.args(["/D", "/S", "/C", command]);
        process
    };
    #[cfg(not(windows))]
    let mut process = {
        use std::os::unix::process::CommandExt;
        let mut process = proc::command("/bin/sh");
        process.args(["-c", command]).process_group(0);
        process
    };
    process.current_dir(root);
    process
}

fn valid_execution_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
}

/// Only project script identifiers cross the shell boundary. Never run manifest bodies or log text.
fn valid_verification_command(command: &str) -> bool {
    if matches!(
        command,
        "cargo check" | "cargo test" | "cargo build" | "go test ./..." | "go build ./..."
    ) {
        return true;
    }
    let Some((manager, script)) = command.split_once(" run ") else { return false };
    matches!(manager, "npm" | "pnpm" | "yarn" | "bun")
        && script.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
        && script.bytes().all(|c| c.is_ascii_alphanumeric() || b":./_-".contains(&c))
}

/// Keep the diagnostic end of both streams, without sending a UI event for each write.
#[derive(Default)]
struct VerificationTail {
    bytes: std::collections::VecDeque<u8>,
    clipped: bool,
}

impl VerificationTail {
    fn push(&mut self, data: &[u8]) {
        let limit = limits().verification_tail_bytes;
        let excess = (self.bytes.len() + data.len()).saturating_sub(limit);
        self.clipped |= excess > 0;
        let drop_count = excess.min(self.bytes.len());
        self.bytes.drain(..drop_count);
        self.bytes.extend(&data[excess - drop_count..]);
    }
}

fn read_verification_output(
    mut reader: impl Read + Send + 'static,
    tail: Arc<Mutex<VerificationTail>>,
) -> JoinHandle<()> {
    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(size) => tail.lock().push(&buf[..size]),
                Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
        }
    })
}

#[derive(Serialize)]
pub struct AgentVerificationResult {
    #[serde(flatten)]
    result: GitActionRunResult,
    output: String,
    clipped: bool,
}

#[tauri::command(async)]
pub fn agent_verify_run(
    app: AppHandle,
    window: tauri::Window,
    state: State<'_, crate::state::AppState>,
    root: String,
    execution_id: String,
    command: String,
) -> AppResult<AgentVerificationResult> {
    let owner = window.label();
    let root = state.authorize_window(owner, &root)?;
    if !valid_execution_id(&execution_id)
        || command.len() > limits().command_bytes
        || !valid_verification_command(&command)
    {
        return Err(AppError::c("git.actionInvalid"));
    }
    // Use the app's shell path, never the user's Git Actions environment or trigger hooks.
    let mut process = shell_command(&command, &root);
    if let Some(path) = crate::toolpath::augmented_path() {
        process.env("PATH", path);
    }
    process.env("NO_COLOR", "1");
    let tail = Arc::new(Mutex::new(VerificationTail::default()));
    let result = run_process(
        app,
        &state,
        owner.to_owned(),
        format!("verify:{owner}:{execution_id}"),
        (process, None),
        Some(tail.clone()),
    )?;
    let mut tail = tail.lock();
    let output = String::from_utf8_lossy(tail.bytes.make_contiguous()).into_owned();
    Ok(AgentVerificationResult { result, output, clipped: tail.clipped })
}

#[tauri::command(async)]
pub fn agent_verify_stop(
    window: tauri::Window,
    state: State<'_, crate::state::AppState>,
    execution_id: String,
) -> bool {
    if !valid_execution_id(&execution_id) {
        return false;
    }
    let owner = window.label();
    let key = format!("verify:{owner}:{execution_id}");
    let process = state.git_action_processes.lock().get(&key).cloned();
    if let Some(process) = process.filter(|p| p.owner == owner) {
        process.stop();
        return true;
    }
    false
}

#[tauri::command(async)]
pub fn git_action_run(
    app: AppHandle,
    window: tauri::Window,
    state: State<'_, crate::state::AppState>,
    root: String,
    execution_id: String,
    action_id: String,
) -> AppResult<GitActionRunResult> {
    let root = state.authorize_window(window.label(), &root)?;
    super::git::require_work_repo(&root.to_string_lossy())?;
    if !valid_execution_id(&execution_id) || action_id.len() > 64 {
        return Err(AppError::c("git.actionInvalid"));
    }
    let owner = window.label().to_owned();
    {
        let running = state.git_action_processes.lock();
        if running.values().any(|process| process.owner == owner) {
            return Err(AppError::c("git.actionRunning"));
        }
    }
    let action = {
        let _lock = CONFIG_LOCK.lock();
        read_actions(&config_path(&app)?)?
            .actions
            .into_iter()
            .find(|action| action.id == action_id)
            .ok_or_else(|| AppError::c("git.actionMissing"))?
    };
    let environment = effective_environment(&app, &root)?;
    let (mut process, script) = prepare_shell_command(action.command.trim(), &root)?;
    process.envs(environment);
    run_process(app, &state, owner, execution_id, (process, script), None)
}

fn run_process(
    app: AppHandle,
    state: &crate::state::AppState,
    owner: String,
    execution_id: String,
    (mut process, script): (Command, Option<ActionScript>),
    capture: Option<Arc<Mutex<VerificationTail>>>,
) -> AppResult<GitActionRunResult> {
    // Reserve the window through registration so two concurrent starts cannot both run scripts.
    let mut running = state.git_action_processes.lock();
    if running.contains_key(&execution_id) || running.values().any(|other| other.owner == owner) {
        return Err(AppError::c("git.actionRunning"));
    }
    process.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let child = process.spawn().map_err(|error| {
        AppError::p("git.actionSpawnFailed", [("error", error.to_string())])
    })?;
    #[cfg(windows)]
    let job = match ActionProcessJob::assign(&child) {
        Ok(job) => Some(job),
        Err(error) => {
            let mut child = child;
            kill_process_tree(&mut child);
            return Err(AppError::p(
                "git.actionSpawnFailed",
                [("error", error.to_string())],
            ));
        }
    };
    let process = Arc::new(GitActionProcess {
        child: Mutex::new(child),
        owner: owner.clone(),
        cancelled: AtomicBool::new(false),
        terminating: AtomicBool::new(false),
        #[cfg(windows)]
        job: Mutex::new(job),
        _script: script,
    });
    running.insert(execution_id.clone(), process.clone());
    drop(running);

    let (stdout, stderr) = {
        let mut child = process.child.lock();
        (child.stdout.take(), child.stderr.take())
    };
    let output_budget = Arc::new(Mutex::new((0_usize, false)));
    let mut readers = Vec::new();
    let read = |pipe: Box<dyn Read + Send>| match &capture {
        Some(tail) => read_verification_output(pipe, tail.clone()),
        None => read_output(
            pipe,
            app.clone(),
            owner.clone(),
            execution_id.clone(),
            output_budget.clone(),
        ),
    };
    if let Some(stdout) = stdout {
        readers.push(read(Box::new(stdout)));
    }
    if let Some(stderr) = stderr {
        readers.push(read(Box::new(stderr)));
    }

    let deadline = Instant::now() + Duration::from_secs(limits().run_timeout_seconds);
    let mut timed_out = false;
    let mut status = None;
    loop {
        let wait_status = process.child.lock().try_wait();
        match wait_status {
            Ok(Some(exit_status)) => {
                status = Some(exit_status);
                break;
            }
            Ok(None) if Instant::now() >= deadline => {
                timed_out = true;
                process.timeout();
                break;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(25)),
            Err(_) => {
                process.stop();
                break;
            }
        }
    }
    while !timed_out && readers.iter().any(|reader| !reader.is_finished()) {
        if process.cancelled.load(Ordering::Acquire) {
            break;
        }
        if Instant::now() >= deadline {
            timed_out = true;
            process.timeout();
            break;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    if timed_out || process.cancelled.load(Ordering::Acquire) {
        let cleanup_deadline = Instant::now() + ACTION_OUTPUT_CLEANUP_GRACE;
        while readers.iter().any(|reader| !reader.is_finished())
            && Instant::now() < cleanup_deadline
        {
            std::thread::sleep(Duration::from_millis(10));
        }
    }
    let stopped = process.cancelled.load(Ordering::Acquire);
    for reader in readers {
        if reader.is_finished() {
            let _ = reader.join();
        }
    }
    {
        let mut running = state.git_action_processes.lock();
        if !timed_out && !stopped {
            process.release_job();
        }
        if running.get(&execution_id).is_some_and(|entry| Arc::ptr_eq(entry, &process)) {
            running.remove(&execution_id);
        }
    }
    let exit_code = status.as_ref().and_then(std::process::ExitStatus::code);
    let success = status.is_some_and(|status| status.success()) && !stopped && !timed_out;
    Ok(GitActionRunResult { success, exit_code, stopped, timed_out })
}

pub fn kill_processes(processes: &mut HashMap<String, Arc<GitActionProcess>>, owner: Option<&str>) {
    let ids: Vec<String> = processes
        .iter()
        .filter(|(_, process)| owner.map_or(true, |owner| process.owner == owner))
        .map(|(id, _)| id.clone())
        .collect();
    let stopped: Vec<Arc<GitActionProcess>> = ids
        .iter()
        .filter_map(|id| processes.remove(id))
        .collect();
    for process in stopped {
        process.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verification_only_runs_portable_commands() {
        for value in ["pnpm run test:unit", "npm run type-check", "cargo test", "go test ./..."] {
            assert!(valid_verification_command(value));
        }
        for value in ["pnpm run -v", "npm run test & echo hi", "npm run test\n", "yarn run ",
                      "bun run x%PATH%", "cargo test; ls", "sh run foo", "npm run test|more"] {
            assert!(!valid_verification_command(value));
        }
    }

    #[test]
    fn verification_keeps_the_tail_across_streams() {
        let mut tail = VerificationTail::default();
        let cap = limits().verification_tail_bytes;
        tail.push(&vec![b'a'; cap + 1]);
        tail.push(b"error");
        assert!(tail.clipped);
        assert_eq!(tail.bytes.len(), cap);
        assert!(tail.bytes.make_contiguous().ends_with(b"error"));
    }

    #[test]
    fn action_validation_accepts_empty_user_configuration_and_rejects_duplicates() {
        assert!(validate_actions(&[]).is_ok());
        let action = GitAction {
            id: "format".into(),
            name: "Format".into(),
            command: "cargo fmt".into(),
            title_color: None,
            show_output: None,
            trigger: None,
        };
        assert!(validate_actions(&[action.clone(), action]).is_err());
    }

    #[test]
    fn trigger_validation_requires_complete_matches_and_rejects_overlapping_actions() {
        let project = project_key(std::env::current_dir().unwrap().as_path()).unwrap();
        let trigger = GitActionTrigger {
            enabled: true,
            conditions: vec!["PUSH".into()],
            projects: vec![project.clone()],
            branches: vec!["main".into()],
            prompt_timeout_seconds: 10,
            auto_run: false,
        };
        let action = |id: &str, trigger| GitAction {
            id: id.into(),
            name: id.into(),
            command: "echo done".into(),
            title_color: None,
            show_output: None,
            trigger: Some(trigger),
        };

        assert!(validate_actions(&[action("first", trigger.clone())]).is_ok());
        assert!(validate_actions(&[
            action("first", trigger.clone()),
            action("second", trigger.clone()),
        ])
        .is_err());
        assert!(validate_actions(&[action(
            "incomplete",
            GitActionTrigger {
                branches: Vec::new(),
                ..trigger
            },
        )])
        .is_err());
    }

    #[test]
    fn trigger_validation_rejects_invalid_branches_and_keeps_disabled_drafts_allowed() {
        let project = project_key(std::env::current_dir().unwrap().as_path()).unwrap();
        let invalid = GitAction {
            id: "deploy".into(),
            name: "Deploy".into(),
            command: "echo deploy".into(),
            title_color: None,
            show_output: Some(false),
            trigger: Some(GitActionTrigger {
                enabled: false,
                conditions: vec!["PUSH".into()],
                projects: vec![project.clone()],
                branches: vec!["bad branch".into()],
                prompt_timeout_seconds: 10,
                auto_run: false,
            }),
        };
        assert!(validate_actions(&[invalid]).is_err());

        let draft = GitAction {
            id: "draft".into(),
            name: "Draft".into(),
            command: "echo draft".into(),
            title_color: None,
            show_output: None,
            trigger: Some(GitActionTrigger {
                enabled: false,
                conditions: vec!["PUSH".into()],
                projects: Vec::new(),
                branches: Vec::new(),
                prompt_timeout_seconds: 10,
                auto_run: false,
            }),
        };
        assert!(validate_actions(&[draft]).is_ok());
    }

    #[test]
    fn missing_actions_file_starts_empty_without_bundled_defaults() {
        let repo = super::super::git_test_repo::TestRepo::new();
        let config = read_actions(&repo.root.join(ACTIONS_CONFIG_FILE)).unwrap();
        assert!(config.actions.is_empty());
        assert!(!config.show_output);
    }

    #[test]
    fn action_execution_timeout_uses_the_shared_300_second_limit() {
        assert_eq!(limits().run_timeout_seconds, 300);
    }

    #[test]
    fn environment_validation_rejects_reserved_script_path_and_case_duplicates() {
        assert!(validate_environment_variables(&[]).is_ok());
        assert!(validate_environment_variables(&[GitActionEnvironmentVariable {
            name: SCRIPT_ENV.into(),
            value: "unsafe".into(),
        }]).is_err());
        assert!(validate_environment_variables(&[
            GitActionEnvironmentVariable { name: "token".into(), value: "a".into() },
            GitActionEnvironmentVariable { name: "TOKEN".into(), value: "b".into() },
        ]).is_err());
    }

    #[test]
    fn project_environment_keys_are_scoped_and_validated() {
        let path_key = format!("path-{}", "a".repeat(64));
        let project_key = format!("project-{}", "b".repeat(64));
        assert!(valid_project_key(&path_key));
        assert!(valid_project_key(&project_key));
        assert!(!valid_project_key(&format!("name-{}", "a".repeat(64))));
    }

    #[test]
    fn project_identity_and_saved_actions_survive_a_directory_rename() {
        let repo = super::super::git_test_repo::TestRepo::new();
        let config_dir = std::env::temp_dir().join(format!(
            "tide-git-action-migration-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&config_dir).unwrap();
        let original_key = project_key(&repo.root).unwrap();
        let old_path_key = path_project_key(&repo.root).unwrap();
        let old_environment_path = project_environment_path_in(&config_dir, &old_path_key).unwrap();
        std::fs::write(
            &old_environment_path,
            serde_json::to_vec(&vec![GitActionEnvironmentVariable {
                name: "BUILD_MODE".into(),
                value: "release".into(),
            }])
            .unwrap(),
        )
        .unwrap();
        std::fs::write(
            config_dir.join(ACTIONS_CONFIG_FILE),
            serde_json::to_vec(&serde_json::json!({
                "showOutput": true,
                "actions": [{
                    "id": "build",
                    "name": "Build",
                    "command": "cargo build",
                    "trigger": { "projects": [old_path_key], "enabled": false }
                }]
            }))
            .unwrap(),
        )
        .unwrap();

        assert_eq!(migrate_project_settings(&config_dir, &repo.root).unwrap(), original_key);
        assert!(!old_environment_path.exists());
        assert_eq!(
            read_environment(&project_environment_path_in(&config_dir, &original_key).unwrap())
                .unwrap()
                .variables[0]
                .value,
            "release"
        );
        assert_eq!(
            read_actions(&config_dir.join(ACTIONS_CONFIG_FILE))
                .unwrap()
                .actions[0]
                .trigger
                .as_ref()
                .unwrap()
                .projects,
            vec![original_key.clone()]
        );

        let renamed = repo.root.with_file_name(format!(
            "{}-renamed",
            repo.root.file_name().unwrap().to_string_lossy()
        ));
        std::fs::rename(&repo.root, &renamed).unwrap();
        assert_eq!(project_key(&renamed).unwrap(), original_key);
        assert_eq!(migrate_project_settings(&config_dir, &renamed).unwrap(), original_key);
        std::fs::rename(&renamed, &repo.root).unwrap();
        assert_eq!(migrate_project_settings(&config_dir, &repo.root).unwrap(), original_key);

        let aliases = read_project_key_aliases(&config_dir).unwrap();
        assert_eq!(resolve_project_key_alias(&aliases, &old_path_key), original_key);
        assert_eq!(
            resolve_project_key_alias(&aliases, &path_project_key(&repo.root).unwrap()),
            original_key
        );
        assert_eq!(portable_project_key(&aliases, &original_key), path_project_key(&repo.root).unwrap());
        let _ = std::fs::remove_dir_all(config_dir);
    }

    #[test]
    fn persisted_actions_and_environment_files_are_tide_specific() {
        assert_eq!(ACTIONS_CONFIG_FILE, "tide-git-actions.json");
        assert_ne!(ACTIONS_CONFIG_FILE, "git-actions.json");
        assert!(GLOBAL_ENVIRONMENT_FILE.starts_with("tide-"));
        assert!(PROJECT_ENVIRONMENT_PREFIX.starts_with("tide-"));
        assert_eq!(SCRIPT_ENV, "TIDE_GIT_ACTION_SCRIPT");
    }
}
