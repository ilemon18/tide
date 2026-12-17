use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{BufReader, Read};
#[cfg(windows)]
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::Duration;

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

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitAction {
    pub id: String,
    pub name: String,
    pub command: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title_color: Option<String>,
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
}

#[derive(Deserialize)]
struct ConfigLimits {
    limits: Limits,
}

fn limits() -> &'static Limits {
    static DATA: std::sync::OnceLock<ConfigLimits> = std::sync::OnceLock::new();
    &DATA
        .get_or_init(|| {
            serde_json::from_str(include_str!("../../../src/lib/gitActionLimits.json"))
                .expect("Git Actions limits")
        })
        .limits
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

fn project_key(root: &Path) -> AppResult<String> {
    let canonical = paths::canon(root).map_err(|error| AppError::io(root, error))?;
    let path = canonical.to_string_lossy().replace('\\', "/");
    #[cfg(windows)]
    let path = path.to_lowercase();
    Ok(format!("path-{:x}", Sha256::digest(path.as_bytes())))
}

fn valid_project_key(key: &str) -> bool {
    let Some(digest) = key.strip_prefix("path-") else {
        return false;
    };
    digest.len() == 64
        && digest
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn project_environment_path_for_key(app: &AppHandle, key: &str) -> AppResult<PathBuf> {
    if !valid_project_key(key) {
        return Err(AppError::c("git.actionEnvironmentInvalid"));
    }
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|error| AppError::new(error.to_string()))?
        .join(format!("tide-git-action-environment-{key}.json")))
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
    }
    Ok(())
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
pub fn git_save_actions(
    app: AppHandle,
    actions: Vec<GitAction>,
    show_output: bool,
    revision: String,
) -> AppResult<GitActions> {
    let _lock = CONFIG_LOCK.lock();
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
    let mut transfer = GitActionEnvironmentTransfer {
        global: global.variables,
        projects: Vec::new(),
    };
    for (key, path) in project_environment_files(&app)? {
        let environment = read_environment(&path)?;
        validate_scope_pair(&environment.variables, &transfer.global)?;
        transfer.projects.push(GitActionEnvironmentProject {
            project_key: key,
            variables: environment.variables,
        });
    }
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
    let global_revision = read_environment(&global_environment_path(&app)?)?.revision;
    let projects = project_keys
        .iter()
        .map(|key| {
            Ok(GitActionEnvironmentProjectRevision {
                project_key: key.clone(),
                revision: read_environment(&project_environment_path_for_key(&app, key)?)?.revision,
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
    let global_path = global_environment_path(&app)?;
    let current_global = read_environment(&global_path)?;
    if current_global.revision != revisions.global_revision {
        return Err(AppError::c("git.actionEnvironmentChanged"));
    }
    let mut all_projects = BTreeMap::new();
    for (key, path) in project_environment_files(&app)? {
        all_projects.insert(key, read_environment(&path)?.variables);
    }
    for project in &transfer.projects {
        let path = project_environment_path_for_key(&app, &project.project_key)?;
        let current = read_environment(&path)?;
        if Some(current.revision.as_str()) != expected.get(project.project_key.as_str()).copied() {
            return Err(AppError::c("git.actionEnvironmentChanged"));
        }
        all_projects.insert(project.project_key.clone(), project.variables.clone());
    }
    if all_projects.len() > limits().environment_projects {
        return Err(AppError::c("git.actionEnvironmentLimit"));
    }
    for variables in all_projects.values() {
        validate_scope_pair(variables, &transfer.global)?;
    }

    save_environment(&global_path, &transfer.global, &revisions.global_revision)?;
    for project in &transfer.projects {
        let revision = expected
            .get(project.project_key.as_str())
            .copied()
            .ok_or_else(|| AppError::c("git.actionEnvironmentInvalid"))?;
        save_environment(
            &project_environment_path_for_key(&app, &project.project_key)?,
            &project.variables,
            revision,
        )?;
    }
    let global_revision = read_environment(&global_path)?.revision;
    let projects = transfer.projects.iter().map(|project| {
        Ok(GitActionEnvironmentProjectRevision {
            project_key: project.project_key.clone(),
            revision: read_environment(&project_environment_path_for_key(&app, &project.project_key)?)?.revision,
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
    _script: Option<ActionScript>,
}

impl GitActionProcess {
    fn stop(&self) {
        let mut child = self.child.lock();
        if matches!(child.try_wait(), Ok(Some(_))) {
            return;
        }
        if self.cancelled.swap(true, Ordering::AcqRel) {
            return;
        }
        kill_process_tree(&mut child);
    }
}

impl Drop for GitActionProcess {
    fn drop(&mut self) {
        self.stop();
    }
}

fn kill_process_tree(child: &mut Child) {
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

fn shell_command(command: &str, root: &Path) -> Command {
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
    process.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let child = process.spawn().map_err(|error| {
        AppError::p("git.actionSpawnFailed", [("error", error.to_string())])
    })?;
    let process = Arc::new(GitActionProcess {
        child: Mutex::new(child),
        owner: owner.clone(),
        cancelled: AtomicBool::new(false),
        _script: script,
    });
    {
        let mut running = state.git_action_processes.lock();
        if running.values().any(|other| other.owner == owner) {
            process.stop();
            return Err(AppError::c("git.actionRunning"));
        }
        running.insert(execution_id.clone(), process.clone());
    }

    let (stdout, stderr) = {
        let mut child = process.child.lock();
        (child.stdout.take(), child.stderr.take())
    };
    let output_budget = Arc::new(Mutex::new((0_usize, false)));
    let mut readers = Vec::new();
    if let Some(stdout) = stdout {
        readers.push(read_output(
            stdout,
            app.clone(),
            owner.clone(),
            execution_id.clone(),
            output_budget.clone(),
        ));
    }
    if let Some(stderr) = stderr {
        readers.push(read_output(
            stderr,
            app.clone(),
            owner.clone(),
            execution_id.clone(),
            output_budget,
        ));
    }

    let status = loop {
        let status = process.child.lock().try_wait();
        match status {
            Ok(Some(status)) => break Some(status),
            Ok(None) => std::thread::sleep(Duration::from_millis(25)),
            Err(_) => {
                process.stop();
                break None;
            }
        }
    };
    let stopped = process.cancelled.load(Ordering::Acquire);
    for reader in readers {
        let _ = reader.join();
    }
    state.git_action_processes.lock().remove(&execution_id);
    let exit_code = status.as_ref().and_then(std::process::ExitStatus::code);
    let success = status.is_some_and(|status| status.success()) && !stopped;
    Ok(GitActionRunResult { success, exit_code, stopped })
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
    fn action_validation_accepts_empty_user_configuration_and_rejects_duplicates() {
        assert!(validate_actions(&[]).is_ok());
        let action = GitAction {
            id: "format".into(),
            name: "Format".into(),
            command: "cargo fmt".into(),
            title_color: None,
        };
        assert!(validate_actions(&[action.clone(), action]).is_err());
    }

    #[test]
    fn missing_actions_file_starts_empty_without_bundled_defaults() {
        let repo = super::super::git_test_repo::TestRepo::new();
        let config = read_actions(&repo.root.join(ACTIONS_CONFIG_FILE)).unwrap();
        assert!(config.actions.is_empty());
        assert!(!config.show_output);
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
        let key = format!("path-{}", "a".repeat(64));
        assert!(valid_project_key(&key));
        assert!(!valid_project_key(&format!("name-{}", "a".repeat(64))));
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
