//! Git's own configuration and credential helpers; no integration with another Git GUI's data.
use super::{
    git,
    git_graph::{read_job, run_command, run_command_timeout, strings},
};
use crate::{
    error::{AppError, AppResult},
    proc,
    state::AppState,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, State, Window};

fn home() -> AppResult<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .ok_or_else(|| AppError::c("git.configUnavailable"))
}
fn config(root: Option<&str>, key: &str, all: bool) -> AppResult<String> {
    config_cancel(root, key, all, None)
}
fn config_cancel(
    root: Option<&str>,
    key: &str,
    all: bool,
    cancel: Option<&AtomicBool>,
) -> AppResult<String> {
    let mut args = strings(&["config"]);
    if root.is_none() {
        args.extend(["--global".into(), "--includes".into()]);
    }
    args.extend([if all { "--get-all" } else { "--get" }.into(), key.into()]);
    let mut command = proc::command("git");
    if let Some(root) = root {
        command.args(["-C", root]);
    }
    command.args(&args);
    match run_command(
        &mut command,
        root.unwrap_or(""),
        &args,
        64 * 1024,
        cancel,
        None,
    ) {
        Ok(bytes) => {
            let text = String::from_utf8_lossy(&bytes);
            Ok(text.strip_suffix('\n').unwrap_or(&text).into())
        }
        Err(error)
            if error.params.get("exitCode").is_some_and(|code| code == "1")
                && error.params.get("message").is_some_and(String::is_empty) =>
        {
            Ok(String::new())
        }
        Err(error) => Err(error),
    }
}
const GLOBAL_KEYS: &[&str] = &[
    "merge.log",
    "merge.ff",
    "pull.rebase",
    "fetch.prune",
    "rerere.enabled",
    "core.autocrlf",
    "core.ignorecase",
    "core.longpaths",
    "http.sslVerify",
    "core.protectNTFS",
    "submodule.recurse",
    "tide.checkSubmodules",
];
#[tauri::command(async)]
pub fn git_global_options() -> AppResult<HashMap<String, String>> {
    GLOBAL_KEYS
        .iter()
        .map(|key| Ok(((*key).to_owned(), config(None, key, false)?)))
        .collect()
}
#[tauri::command(async)]
pub fn git_global_identity() -> AppResult<super::git_ui::GitIdentity> {
    Ok(super::git_ui::GitIdentity {
        name: config(None, "user.name", false)?,
        email: config(None, "user.email", false)?,
    })
}
#[tauri::command(async)]
pub fn git_set_global_option(
    app: AppHandle,
    key: String,
    value: String,
    scope: Option<String>,
) -> AppResult<()> {
    if !GLOBAL_KEYS.contains(&key.as_str())
        || ![
            "",
            "true",
            "false",
            "input",
            "only",
            "merges",
            "interactive",
        ]
        .contains(&value.as_str())
    {
        return Err(AppError::c("git.invalidPreference"));
    }
    if !value.is_empty()
        && !["true", "false"].contains(&value.as_str())
        && !matches!(
            (key.as_str(), value.as_str()),
            ("core.autocrlf", "input")
                | ("merge.ff", "only")
                | ("pull.rebase", "merges" | "interactive")
        )
    {
        return Err(AppError::c("git.invalidPreference"));
    }
    let scope = scope.as_deref().unwrap_or("global");
    if scope != "global" && !(scope == "system" && key == "core.longpaths") {
        return Err(AppError::c("git.invalidPreference"));
    }
    let scope = format!("--{scope}");
    let args = if value.is_empty() {
        strings(&["config", &scope, "--unset-all", &key])
    } else {
        strings(&["config", &scope, &key, &value])
    };
    let mut command = proc::command("git");
    command.args(&args);
    match run_command(&mut command, "", &args, 64 * 1024, None, None) {
        Err(error)
            if value.is_empty() && error.params.get("exitCode").is_some_and(|code| code == "5") => {
        }
        other => {
            other?;
        }
    }
    let _ = app.emit("git:config-changed", ());
    Ok(())
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalConfiguration {
    pub options: HashMap<String, String>,
    pub aliases: Vec<ConfigEntry>,
    pub rewrites: Vec<ConfigEntry>,
    pub helpers: Vec<String>,
    pub system_longpaths: String,
}
#[derive(Serialize)]
pub struct ConfigEntry {
    pub key: String,
    pub value: String,
}
#[tauri::command(async)]
pub fn git_global_configuration(
    state: State<'_, AppState>,
    window: Window,
    request_id: String,
) -> AppResult<GlobalConfiguration> {
    let guard = read_job(&state, &window, "", &request_id)?;
    let args = strings(&["config", "--global", "--includes", "--null", "--list"]);
    let mut command = proc::command("git");
    command.args(&args);
    let data = match run_command(
        &mut command,
        "",
        &args,
        256 * 1024,
        Some(&guard.job.cancel),
        None,
    ) {
        Err(error)
            if error
                .params
                .get("exitCode")
                .is_some_and(|code| code == "128")
                && !home()?.join(".gitconfig").exists() =>
        {
            vec![]
        }
        other => other?,
    };
    let text = String::from_utf8_lossy(&data);
    let mut options = HashMap::new();
    let mut aliases = std::collections::BTreeMap::new();
    let mut rewrites = Vec::new();
    let mut helpers = Vec::new();
    for entry in text.split('\0') {
        let Some((key, value)) = entry.split_once('\n') else {
            continue;
        };
        if GLOBAL_KEYS.contains(&key) {
            options.insert(key.to_owned(), value.to_owned());
        } else if key.starts_with("alias.") && (aliases.len() < 200 || aliases.contains_key(key)) {
            aliases.insert(key.to_owned(), value.to_owned());
        } else if key.starts_with("url.") && key.ends_with(".insteadof") && rewrites.len() < 200 {
            rewrites.push(ConfigEntry {
                key: key.into(),
                value: value.into(),
            });
        } else if key == "credential.helper" && helpers.len() < 32 {
            if value.is_empty() {
                helpers.clear();
            } else {
                helpers.push(value.to_owned());
            }
        }
    }
    let args = strings(&[
        "config",
        "--system",
        "--includes",
        "--get",
        "core.longpaths",
    ]);
    let mut command = proc::command("git");
    command.args(&args);
    let system_longpaths =
        match run_command(&mut command, "", &args, 1024, Some(&guard.job.cancel), None) {
            Ok(bytes) => String::from_utf8_lossy(&bytes).trim().to_owned(),
            Err(error)
                if error
                    .params
                    .get("exitCode")
                    .is_some_and(|code| code == "1" || code == "128") =>
            {
                String::new()
            }
            Err(error) => return Err(error),
        };
    Ok(GlobalConfiguration {
        options,
        aliases: aliases
            .into_iter()
            .map(|(key, value)| ConfigEntry { key, value })
            .collect(),
        rewrites,
        helpers,
        system_longpaths,
    })
}
fn editable_key(key: &str) -> bool {
    if key == "credential.helper" {
        return true;
    }
    if let Some(alias) = key.strip_prefix("alias.") {
        return !alias.is_empty()
            && alias.len() <= 64
            && alias
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'-');
    }
    if let Some(base) = key.strip_prefix("url.").and_then(|key| {
        key.strip_suffix(".insteadOf")
            .or_else(|| key.strip_suffix(".insteadof"))
    }) {
        return !base.is_empty() && base.len() <= 1024 && !base.chars().any(char::is_control);
    }
    false
}
#[tauri::command(async)]
pub fn git_edit_global_entry(
    app: AppHandle,
    key: String,
    value: String,
    remove: bool,
) -> AppResult<()> {
    if !editable_key(&key)
        || value.is_empty()
        || value.len() > 4096
        || value.chars().any(char::is_control)
    {
        return Err(AppError::c("git.invalidPreference"));
    }
    let args = if remove {
        strings(&[
            "config",
            "--global",
            "--fixed-value",
            "--unset-all",
            "--",
            &key,
            &value,
        ])
    } else if key.starts_with("alias.") {
        strings(&["config", "--global", "--replace-all", "--", &key, &value])
    } else {
        strings(&["config", "--global", "--add", "--", &key, &value])
    };
    let mut command = proc::command("git");
    command.args(&args);
    run_command(&mut command, "", &args, 64 * 1024, None, None)?;
    let _ = app.emit("git:config-changed", ());
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpAccount {
    pub url: String,
    pub host: String,
    pub username: String,
    pub stored: bool,
    pub status: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthenticationInfo {
    pub helpers: Vec<String>,
    pub global_helpers: Vec<String>,
    pub accounts: Vec<HttpAccount>,
    pub discovery_limited: bool,
}
fn http_url(value: &str) -> AppResult<reqwest::Url> {
    let mut url = reqwest::Url::parse(value).map_err(|_| AppError::c("git.invalidRemote"))?;
    if value.len() > 4096
        || !["http", "https"].contains(&url.scheme())
        || url.host_str().is_none()
        || value.contains(['\n', '\r', '\0'])
    {
        return Err(AppError::c("git.invalidRemote"));
    }
    let _ = url.set_password(None);
    url.set_query(None);
    url.set_fragment(None);
    Ok(url)
}
fn helpers(root: Option<&str>) -> AppResult<Vec<String>> {
    helpers_cancel(root, None)
}
fn scope_config_values(
    scope: &str,
    key: &str,
    cancel: Option<&AtomicBool>,
) -> AppResult<Option<String>> {
    let args = strings(&[
        "config",
        &format!("--{scope}"),
        "--includes",
        "--get-all",
        key,
    ]);
    let mut command = proc::command("git");
    command.current_dir(home()?).args(&args);
    match run_command(&mut command, "", &args, 64 * 1024, cancel, None) {
        Ok(bytes) => {
            let text = String::from_utf8_lossy(&bytes);
            Ok(Some(text.strip_suffix('\n').unwrap_or(&text).into()))
        }
        Err(error) if error.params.get("exitCode").is_some_and(|code| code == "1") => Ok(None),
        Err(error) => Err(error),
    }
}
fn helpers_cancel(root: Option<&str>, cancel: Option<&AtomicBool>) -> AppResult<Vec<String>> {
    let values = if root.is_some() {
        vec![Some(config_cancel(
            root,
            "credential.helper",
            true,
            cancel,
        )?)]
    } else {
        // Apple's built-in gitconfig has scope "unknown" and is omitted by --system.
        // Read the effective chain, excluding repository/worktree configuration.
        let args = strings(&[
            "config",
            "--includes",
            "--show-scope",
            "--get-all",
            "credential.helper",
        ]);
        let mut command = proc::command("git");
        command.current_dir(home()?).args(&args);
        let values = match run_command(&mut command, "", &args, 64 * 1024, cancel, None) {
            Ok(bytes) => Some(global_helper_values(&String::from_utf8_lossy(&bytes))),
            Err(error) if error.params.get("exitCode").is_some_and(|code| code == "1") => None,
            Err(error) => return Err(error),
        };
        vec![values]
    };
    let mut helpers = Vec::new();
    for values in values.into_iter().flatten() {
        for value in values.split('\n') {
            if value.is_empty() {
                helpers.clear();
            } else {
                helpers.push(value.to_owned());
            }
        }
    }
    Ok(helpers)
}
fn global_helper_values(output: &str) -> String {
    output
        .lines()
        .filter_map(|line| {
            let (scope, value) = line.split_once('\t')?;
            (!matches!(scope, "local" | "worktree")).then_some(value)
        })
        .collect::<Vec<_>>()
        .join("\n")
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CredentialDiscovery {
    known_hosts: Vec<String>,
    accounts: usize,
    store_file_bytes: u64,
    store_files: usize,
}
fn credential_discovery() -> &'static CredentialDiscovery {
    static CONFIG: std::sync::OnceLock<CredentialDiscovery> = std::sync::OnceLock::new();
    CONFIG.get_or_init(|| {
        serde_json::from_str(include_str!("../../../src/lib/gitCredentialDiscovery.json"))
            .expect("bundled Git credential discovery config")
    })
}
fn stored_account_sources(
    helpers: &[String],
    cancel: &AtomicBool,
) -> AppResult<Vec<AccountRecord>> {
    let limits = credential_discovery();
    let mut files = Vec::new();
    for helper in helpers {
        let Some(words) = ssh_words(helper) else {
            continue;
        };
        if words.first().map(String::as_str) != Some("store") {
            continue;
        }
        let explicit = words.iter().enumerate().find_map(|(index, word)| {
            word.strip_prefix("--file=").map(String::from).or_else(|| {
                if word == "--file" {
                    words.get(index + 1).cloned()
                } else {
                    None
                }
            })
        });
        if let Some(path) = explicit {
            files.push(if let Some(relative) = path.strip_prefix("~/") {
                home()?.join(relative)
            } else {
                let path = PathBuf::from(path);
                if path.is_absolute() {
                    path
                } else {
                    home()?.join(path)
                }
            });
        } else {
            files.push(home()?.join(".git-credentials"));
            files.push(
                std::env::var_os("XDG_CONFIG_HOME")
                    .map(PathBuf::from)
                    .unwrap_or(home()?.join(".config"))
                    .join("git/credentials"),
            );
        }
    }
    let mut result = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for path in files.into_iter().take(limits.store_files) {
        if cancel.load(Ordering::Relaxed) {
            return Err(AppError::c("git.readCancelled"));
        }
        if !seen.insert(path.clone()) || !path.is_file() {
            continue;
        }
        use std::io::{BufRead, Read};
        let file = std::fs::File::open(&path).map_err(|error| AppError::io(&path, error))?;
        for line in std::io::BufReader::new(file.take(limits.store_file_bytes))
            .lines()
            .take(limits.accounts)
        {
            let line = line.map_err(|error| AppError::io(&path, error))?;
            let Ok(mut url) = reqwest::Url::parse(&line) else {
                continue;
            };
            if !["http", "https"].contains(&url.scheme())
                || url.host_str().is_none()
                || !url.password().is_some_and(|secret| !secret.is_empty())
            {
                continue;
            }
            let username = url.username().to_owned();
            if username.len() > 1024 {
                continue;
            }
            let _ = url.set_username("");
            let _ = url.set_password(None);
            url.set_query(None);
            url.set_fragment(None);
            result.push(AccountRecord {
                url: url.to_string(),
                username,
            });
            if result.len() >= limits.accounts {
                return Ok(result);
            }
        }
    }
    Ok(result)
}

fn helper_command(
    root: Option<&str>,
    action: &str,
    data: &str,
    cancel: Option<&AtomicBool>,
) -> AppResult<Vec<u8>> {
    let mut command = if let Some(root) = root {
        git::git_cmd(root)
    } else {
        let mut command = proc::command("git");
        command.env("GIT_TERMINAL_PROMPT", "0").current_dir(home()?);
        command
    };
    command
        .env("GCM_INTERACTIVE", "Never")
        .env("GIT_ASKPASS", "true");
    let mut args = Vec::new();
    if root.is_none() {
        args.extend(strings(&["-c", "credential.helper="]));
        for helper in helpers(None)? {
            args.extend(["-c".into(), format!("credential.helper={helper}")]);
        }
    }
    args.extend(strings(&[
        "-c",
        "credential.interactive=false",
        "credential",
        action,
    ]));
    command.args(&args);
    run_command_timeout(
        &mut command,
        root.unwrap_or(""),
        &args,
        64 * 1024,
        cancel,
        Some(data.as_bytes()),
        if action == "fill" { 5 } else { 30 },
    )
    .map_err(|mut error| {
        if let Some(secret) = data
            .lines()
            .find_map(|line| line.strip_prefix("password="))
            .filter(|secret| !secret.is_empty())
        {
            for value in error.params.values_mut() {
                *value = value.replace(secret, "[redacted]");
            }
        }
        error
    })
}
fn credential_input(
    url: &reqwest::Url,
    username: Option<&str>,
    password: Option<&str>,
) -> AppResult<String> {
    if username.is_some_and(|value| value.contains(['\n', '\r', '\0']))
        || password.is_some_and(|value| value.contains(['\n', '\r', '\0']))
    {
        return Err(AppError::c("git.invalidIdentity"));
    }
    if username.is_some_and(|value| value.len() > 1024)
        || password.is_some_and(|value| value.len() > 64 * 1024)
    {
        return Err(AppError::c("git.invalidIdentity"));
    }
    let host = format!(
        "{}{}",
        url.host_str().unwrap_or(""),
        url.port()
            .map(|port| format!(":{port}"))
            .unwrap_or_default()
    );
    let mut data = format!(
        "protocol={}\nhost={}\npath={}\n",
        url.scheme(),
        host,
        url.path().trim_start_matches('/')
    );
    if let Some(username) = username {
        data.push_str(&format!("username={username}\n"));
    }
    if let Some(password) = password {
        data.push_str(&format!("password={password}\n"));
    }
    data.push('\n');
    Ok(data)
}
#[tauri::command(async)]
pub fn git_authentication(
    app: AppHandle,
    state: State<'_, AppState>,
    window: Window,
    root: Option<String>,
    request_id: String,
) -> AppResult<AuthenticationInfo> {
    let root = root
        .map(|root| state.authorize_window(window.label(), &root))
        .transpose()?
        .map(|path| path.to_string_lossy().into_owned());
    let guard = read_job(&state, &window, root.as_deref().unwrap_or(""), &request_id)?;
    let helpers = helpers_cancel(None, Some(&guard.job.cancel))?;
    let global_helpers =
        scope_config_values("global", "credential.helper", Some(&guard.job.cancel))?
            .unwrap_or_default()
            .split('\n')
            .filter(|value| !value.is_empty())
            .map(String::from)
            .collect();
    let mut accounts = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let deadline = Instant::now() + Duration::from_secs(10);
    let mut probes = 0;
    let use_path = config_cancel(
        None,
        "credential.useHttpPath",
        false,
        Some(&guard.job.cancel),
    )?
    .eq_ignore_ascii_case("true");
    let mut sources: Vec<_> = account_records(&accounts_path(&app)?)?
        .into_iter()
        .map(|record| (record, false, false))
        .collect();
    sources.extend(
        stored_account_sources(&helpers, &guard.job.cancel)?
            .into_iter()
            .map(|record| (record, false, true)),
    );
    sources.extend(credential_discovery().known_hosts.iter().map(|url| {
        (
            AccountRecord {
                url: url.clone(),
                username: String::new(),
            },
            true,
            false,
        )
    }));
    for root in crate::open_root_paths(&app).into_iter().take(8) {
        if guard.job.cancel.load(Ordering::Relaxed) {
            return Err(AppError::c("git.readCancelled"));
        }
        if Instant::now() >= deadline {
            break;
        }
        let Ok(remotes) = super::git_config::remotes(&root) else {
            continue;
        };
        for remote in remotes.into_iter().take(16) {
            let Ok(mut url) = http_url(&remote.url) else {
                continue;
            };
            let _ = url.set_username("");
            sources.push((
                AccountRecord {
                    url: url.to_string(),
                    username: String::new(),
                },
                true,
                false,
            ));
        }
    }
    for (record, only_saved, known_saved) in
        sources.into_iter().take(credential_discovery().accounts)
    {
        if guard.job.cancel.load(Ordering::Relaxed) {
            return Err(AppError::c("git.readCancelled"));
        }
        let mut url = http_url(&record.url)?;
        let _ = url.set_username("");
        let configured = record.username;
        let key = if use_path {
            format!("{}|{}", url, configured)
        } else {
            format!(
                "{}://{}:{}|{}",
                url.scheme(),
                url.host_str().unwrap_or(""),
                url.port_or_known_default().unwrap_or(0),
                configured
            )
        };
        if !seen.insert(key) {
            continue;
        }
        let mut username = configured;
        let mut stored = known_saved;
        let mut status = if known_saved {
            "saved"
        } else if helpers.is_empty() {
            "missing"
        } else {
            "unavailable"
        };
        if !known_saved && !helpers.is_empty() && probes < 8 && Instant::now() < deadline {
            probes += 1;
            match helper_command(
                None,
                "fill",
                &credential_input(
                    &url,
                    if username.is_empty() {
                        None
                    } else {
                        Some(&username)
                    },
                    None,
                )?,
                Some(&guard.job.cancel),
            ) {
                Ok(bytes) => {
                    stored = String::from_utf8_lossy(&bytes).lines().any(|line| {
                        line.strip_prefix("password=")
                            .is_some_and(|value| !value.is_empty())
                    });
                    username = String::from_utf8_lossy(&bytes)
                        .lines()
                        .find_map(|line| line.strip_prefix("username="))
                        .unwrap_or(&username)
                        .to_owned();
                    status = if stored { "saved" } else { "missing" };
                }
                Err(error) => {
                    let message = error
                        .params
                        .get("message")
                        .map(String::as_str)
                        .unwrap_or("");
                    if message.lines().count() == 1 && message.starts_with("fatal: could not read")
                    {
                        status = "missing";
                    }
                }
            }
        }
        if only_saved && !stored {
            continue;
        }
        accounts.push(HttpAccount {
            host: url.host_str().unwrap_or("").into(),
            url: url.to_string(),
            username,
            stored,
            status: status.into(),
        });
    }
    let mut resolved = std::collections::HashSet::new();
    accounts.retain(|account| {
        let key = if use_path {
            account.url.clone()
        } else {
            reqwest::Url::parse(&account.url)
                .map(|url| {
                    format!(
                        "{}://{}:{}",
                        url.scheme(),
                        url.host_str().unwrap_or(""),
                        url.port_or_known_default().unwrap_or(0)
                    )
                })
                .unwrap_or_default()
        };
        resolved.insert((key, account.username.clone()))
    });
    if guard.job.cancel.load(Ordering::Relaxed) {
        return Err(AppError::c("git.readCancelled"));
    }
    Ok(AuthenticationInfo {
        discovery_limited: helpers.iter().any(|helper| !helper.starts_with("store")),
        helpers,
        global_helpers,
        accounts,
    })
}
#[derive(Deserialize)]
pub struct CredentialChange {
    pub url: String,
    pub username: String,
    pub password: Option<String>,
    pub remove: bool,
}
#[tauri::command(async)]
pub fn git_save_credential(
    app: AppHandle,
    state: State<'_, AppState>,
    root: Option<String>,
    change: CredentialChange,
) -> AppResult<()> {
    if let Some(root) = root {
        state.authorize(&root)?;
    }
    let root: Option<String> = None;
    let helpers = helpers(root.as_deref())?;
    let safe = |helper: &str| {
        [
            "osxkeychain",
            "manager",
            "manager-core",
            "wincred",
            "libsecret",
            "cache",
            "store",
        ]
        .iter()
        .any(|name| {
            helper == *name
                || helper.starts_with(&format!("{name} "))
                || helper.ends_with(&format!("git-credential-{name}"))
                || helper.ends_with(&format!("git-credential-{name}.exe"))
        })
    };
    if helpers.is_empty() || helpers.iter().any(|helper| !safe(helper)) {
        return Err(AppError::c("git.credentialHelperMissing"));
    }
    let url = http_url(&change.url)?;
    let data = credential_input(&url, Some(&change.username), change.password.as_deref())?;
    if !change.remove
        && change
            .password
            .as_ref()
            .is_none_or(|password| password.is_empty())
    {
        let bytes = helper_command(None, "fill", &data, None)?;
        if !String::from_utf8_lossy(&bytes).lines().any(|line| {
            line.strip_prefix("password=")
                .is_some_and(|secret| !secret.is_empty())
        }) {
            return Err(AppError::c("git.credentialHelperMissing"));
        }
    } else {
        helper_command(
            None,
            if change.remove { "reject" } else { "approve" },
            &data,
            None,
        )?;
    }
    let mut url = url;
    let _ = url.set_username("");
    remember_account(
        &accounts_path(&app)?,
        AccountRecord {
            url: url.to_string(),
            username: change.username,
        },
        change.remove,
    )
    .map_err(|error| {
        AppError::p(
            "git.accountRecordsWriteFailed",
            [("error", error.to_string())],
        )
    })
}
#[derive(Clone, Serialize, Deserialize)]
struct AccountRecord {
    url: String,
    username: String,
}
fn accounts_path(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|error| AppError::new(error.to_string()))?
        .join("git_http_accounts.json"))
}
fn account_records(path: &std::path::Path) -> AppResult<Vec<AccountRecord>> {
    if !path.exists() {
        return Ok(vec![]);
    }
    if std::fs::metadata(path)?.len() > 128 * 1024 {
        return Err(AppError::c("git.accountRecordsInvalid"));
    }
    let records: Vec<AccountRecord> = serde_json::from_slice(&std::fs::read(path)?)
        .map_err(|_| AppError::c("git.accountRecordsInvalid"))?;
    if records.len() > 32 {
        return Err(AppError::c("git.accountRecordsInvalid"));
    }
    for record in &records {
        let url = http_url(&record.url)?;
        let _ = credential_input(&url, Some(&record.username), None)?;
    }
    Ok(records)
}
fn remember_account(path: &std::path::Path, record: AccountRecord, remove: bool) -> AppResult<()> {
    static LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());
    let _guard = LOCK.lock();
    let mut records = account_records(path)?;
    records.retain(|item| item.url != record.url || item.username != record.username);
    if !remove {
        records.insert(0, record);
    }
    records.truncate(32);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let data =
        serde_json::to_vec(&records).map_err(|_| AppError::c("git.accountRecordsInvalid"))?;
    if data.len() > 128 * 1024 {
        return Err(AppError::c("git.accountRecordsInvalid"));
    }
    crate::paths::write_atomic(path, &data)?;
    Ok(())
}

fn quote_command(path: &std::path::Path) -> String {
    format!("'{}'", path.to_string_lossy().replace('\'', "'\\''"))
}
fn credential_response(prompt: &str, username: &str, password: &str) -> Option<String> {
    let prompt = prompt.to_ascii_lowercase();
    if prompt.trim_start().starts_with("username") {
        Some(username.to_owned())
    } else if prompt.trim_start().starts_with("password") {
        Some(password.to_owned())
    } else {
        None
    }
}
/// Git invokes this before the desktop runtime initializes. Its output goes only to Git's askpass pipe.
pub fn credential_askpass() -> Option<i32> {
    let args: Vec<_> = std::env::args().collect();
    if args.get(1).map(String::as_str) != Some("--tide-git-credential-askpass") {
        return None;
    }
    let response = credential_response(
        args.get(2).map(String::as_str).unwrap_or(""),
        &std::env::var("TIDE_GIT_USERNAME").unwrap_or_default(),
        &std::env::var("TIDE_GIT_PASSWORD").unwrap_or_default(),
    );
    if let Some(response) = response {
        println!("{response}");
        Some(0)
    } else {
        Some(1)
    }
}
#[tauri::command(async)]
pub fn git_test_credential(
    state: State<'_, AppState>,
    window: Window,
    root: Option<String>,
    request_id: String,
    change: CredentialChange,
) -> AppResult<()> {
    if let Some(root) = root {
        state.authorize_window(window.label(), &root)?;
    }
    let root: Option<String> = None;
    let guard = read_job(&state, &window, root.as_deref().unwrap_or(""), &request_id)?;
    let mut url = http_url(&change.url)?;
    let _ = url.set_username("");
    let _ = credential_input(&url, Some(&change.username), change.password.as_deref())?;
    let mut args = Vec::new();
    let mut command = if let Some(root) = &root {
        git::git_cmd(root)
    } else {
        let mut command = proc::command("git");
        command.env("GIT_TERMINAL_PROMPT", "0").current_dir(home()?);
        command
    };
    command.env("GCM_INTERACTIVE", "Never").env("LC_ALL", "C");
    let _ = url.set_username(&change.username);
    if let Some(password) = change
        .password
        .as_ref()
        .filter(|password| !password.is_empty())
    {
        args.extend(strings(&["-c", "credential.helper="]));
        command
            .env(
                "GIT_ASKPASS",
                format!(
                    "{} --tide-git-credential-askpass",
                    quote_command(&std::env::current_exe()?)
                ),
            )
            .env("TIDE_GIT_USERNAME", &change.username)
            .env("TIDE_GIT_PASSWORD", password);
    } else {
        command.env("GIT_ASKPASS", "true");
        args.extend(strings(&["-c", "credential.helper="]));
        for helper in helpers(None)? {
            args.extend(["-c".into(), format!("credential.helper={helper}")]);
        }
        let _ = url.set_username(&change.username);
    }
    args.extend(strings(&[
        "ls-remote",
        "--symref",
        "--exit-code",
        "--",
        url.as_str(),
        "HEAD",
    ]));
    command.args(&args);
    match run_command_timeout(
        &mut command,
        root.as_deref().unwrap_or(""),
        &args,
        16 * 1024,
        Some(&guard.job.cancel),
        None,
        20,
    ) {
        Ok(_) => Ok(()),
        Err(error) if error.params.get("exitCode").is_some_and(|code| code == "2") => Ok(()),
        Err(mut error) => {
            if let Some(secret) = change.password.as_ref().filter(|secret| !secret.is_empty()) {
                for value in error.params.values_mut() {
                    *value = value.replace(secret, "[redacted]");
                }
            }
            Err(error)
        }
    }
}

#[derive(Default, Deserialize, Serialize, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SshPaths {
    pub key_path: String,
    pub config_path: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshCommandInfo {
    pub command: String,
    pub paths: Option<SshPaths>,
}
fn ssh_words(value: &str) -> Option<Vec<String>> {
    let mut result = Vec::new();
    let mut word = String::new();
    let mut quote = None;
    let mut chars = value.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\\' && quote != Some('\'') {
            if quote == Some('"')
                && chars
                    .peek()
                    .is_some_and(|next| !['$', '`', '"', '\\'].contains(next))
            {
                word.push(ch);
            } else {
                word.push(chars.next()?);
            }
            continue;
        }
        if quote != Some('\'') && ['$', '`'].contains(&ch) {
            return None;
        }
        if let Some(q) = quote {
            if ch == q {
                quote = None;
            } else {
                word.push(ch);
            }
        } else if ch == '\'' || ch == '"' {
            quote = Some(ch);
        } else if ch.is_whitespace() {
            if !word.is_empty() {
                result.push(std::mem::take(&mut word));
            }
        } else if [';', '|', '&', '<', '>'].contains(&ch) {
            return None;
        } else {
            word.push(ch);
        }
    }
    if quote.is_some() {
        return None;
    }
    if !word.is_empty() {
        result.push(word);
    }
    Some(result)
}
fn ssh_paths(command: &str) -> Option<SshPaths> {
    if command.is_empty() {
        return Some(SshPaths::default());
    }
    let words = ssh_words(command)?;
    if words.first().map(String::as_str) != Some("ssh") {
        return None;
    }
    let mut paths = SshPaths::default();
    let mut index = 1;
    while index < words.len() {
        let value = words.get(index + 1)?;
        match words[index].as_str() {
            "-i" if paths.key_path.is_empty() => paths.key_path = value.clone(),
            "-F" if paths.config_path.is_empty() => paths.config_path = value.clone(),
            "-o" if value == "IdentitiesOnly=yes" => (),
            _ => return None,
        }
        index += 2;
    }
    Some(paths)
}
fn ssh_command(paths: &SshPaths) -> String {
    let quote = |value: &str| format!("'{}'", value.replace('\'', "'\\''"));
    let mut command = String::from("ssh");
    if !paths.key_path.is_empty() {
        command.push_str(&format!(
            " -i {} -o IdentitiesOnly=yes",
            quote(&paths.key_path)
        ));
    }
    if !paths.config_path.is_empty() {
        command.push_str(&format!(" -F {}", quote(&paths.config_path)));
    }
    if command == "ssh" {
        String::new()
    } else {
        command
    }
}
fn checked_ssh_path(value: &str) -> AppResult<String> {
    if value.is_empty() {
        return Ok(String::new());
    }
    if value.len() > 4096 || value.contains(['\n', '\r', '\0']) {
        return Err(AppError::c("git.invalidSshPath"));
    }
    let path = if let Some(relative) = value
        .strip_prefix("~/")
        .or_else(|| value.strip_prefix("~\\"))
    {
        home()?.join(relative)
    } else {
        PathBuf::from(value)
    };
    if !path.is_absolute() {
        return Err(AppError::c("git.invalidSshPath"));
    }
    let metadata = std::fs::metadata(&path).map_err(|error| AppError::io(&path, error))?;
    if !metadata.is_file() {
        return Err(AppError::c("git.invalidSshPath"));
    }
    // Validate only metadata. Private key contents are never read or copied.
    Ok(path.to_string_lossy().into_owned())
}
fn ssh_scope_value(
    root: Option<&str>,
    scope: &str,
    cancel: Option<&AtomicBool>,
) -> AppResult<String> {
    let args = strings(&[
        "config",
        &format!("--{scope}"),
        "--includes",
        "--get",
        "core.sshCommand",
    ]);
    let mut command = proc::command("git");
    if let Some(root) = root {
        command.args(["-C", root]);
    }
    command.args(&args);
    match run_command(
        &mut command,
        root.unwrap_or(""),
        &args,
        64 * 1024,
        cancel,
        None,
    ) {
        Ok(bytes) => Ok(String::from_utf8_lossy(&bytes).trim_end().into()),
        Err(error) if error.params.get("exitCode").is_some_and(|code| code == "1") => {
            Ok(String::new())
        }
        Err(error) => Err(error),
    }
}
#[tauri::command(async)]
pub fn git_set_ssh_paths(
    app: AppHandle,
    paths: SshPaths,
    expected_command: String,
) -> AppResult<()> {
    save_ssh_paths(None, "global", paths, &expected_command)?;
    let _ = app.emit("git:config-changed", ());
    Ok(())
}

fn save_ssh_paths(
    root: Option<&str>,
    scope: &str,
    paths: SshPaths,
    expected_command: &str,
) -> AppResult<()> {
    if expected_command.len() > 64 * 1024 {
        return Err(AppError::c("git.outputLimit"));
    }
    let paths = SshPaths {
        key_path: checked_ssh_path(&paths.key_path)?,
        config_path: checked_ssh_path(&paths.config_path)?,
    };
    if ssh_scope_value(root, scope, None)? != expected_command {
        return Err(AppError::c("git.sshConfigChanged"));
    }
    let value = ssh_command(&paths);
    let args = if value.is_empty() {
        strings(&[
            "config",
            &format!("--{scope}"),
            "--unset-all",
            "core.sshCommand",
        ])
    } else {
        strings(&[
            "config",
            &format!("--{scope}"),
            "--replace-all",
            "--",
            "core.sshCommand",
            &value,
        ])
    };
    let mut command = proc::command("git");
    if let Some(root) = root {
        command.args(["-C", root]);
    }
    command.args(&args);
    match run_command(
        &mut command,
        root.unwrap_or(""),
        &args,
        64 * 1024,
        None,
        None,
    ) {
        Err(error)
            if value.is_empty() && error.params.get("exitCode").is_some_and(|code| code == "5") =>
        {
            ()
        }
        result => {
            result?;
        }
    }
    Ok(())
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshInfo {
    pub config_path: String,
    pub global: SshCommandInfo,
    pub effective_command: String,
    pub environment_override: bool,
    pub keys: Vec<String>,
    pub hosts: Vec<HashMap<String, String>>,
}
#[tauri::command(async)]
pub fn git_ssh_info(
    state: State<'_, AppState>,
    window: Window,
    root: Option<String>,
    request_id: String,
) -> AppResult<SshInfo> {
    let root = root
        .map(|root| state.authorize_window(window.label(), &root))
        .transpose()?
        .map(|path| path.to_string_lossy().into_owned());
    let guard = read_job(&state, &window, root.as_deref().unwrap_or(""), &request_id)?;
    let global_command = ssh_scope_value(None, "global", Some(&guard.job.cancel))?;
    let effective_command = global_command.clone();
    let effective = ssh_paths(&effective_command).unwrap_or_default();
    let config_path = if effective.config_path.is_empty() {
        home()?.join(".ssh/config")
    } else {
        PathBuf::from(&effective.config_path)
    };
    let mut hosts = Vec::new();
    let mut names = std::collections::BTreeSet::new();
    if let Ok(meta) = std::fs::metadata(&config_path) {
        if meta.len() <= 64 * 1024 {
            for line in std::fs::read_to_string(&config_path)?.lines() {
                let mut fields = line.split_whitespace();
                if fields
                    .next()
                    .is_some_and(|key| key.eq_ignore_ascii_case("Host"))
                {
                    names.extend(
                        fields
                            .filter(|name| !name.starts_with('!') && !name.contains(['*', '?']))
                            .take(32)
                            .map(String::from),
                    );
                }
            }
        }
    }
    if let Some(root) = &root {
        for remote in super::git_config::remotes(root)?.into_iter().take(16) {
            let host = reqwest::Url::parse(&remote.url)
                .ok()
                .filter(|url| url.scheme() == "ssh")
                .and_then(|url| url.host_str().map(String::from))
                .or_else(|| {
                    remote
                        .url
                        .split_once('@')
                        .and_then(|(_, rest)| rest.split_once(':').map(|(host, _)| host.to_owned()))
                });
            if let Some(host) = host {
                names.insert(host);
            }
        }
    }
    let deadline = Instant::now() + Duration::from_secs(10);
    for host in names
        .into_iter()
        .take(16)
        .filter(|host| !host.starts_with('-') && !host.contains(['\n', '\r', '\0', ' ']))
    {
        if guard.job.cancel.load(Ordering::Relaxed) {
            return Err(AppError::c("git.readCancelled"));
        }
        if Instant::now() >= deadline {
            break;
        }
        let mut command = proc::command("ssh");
        let mut args = strings(&["-G"]);
        if !effective.key_path.is_empty() {
            args.extend([
                "-i".into(),
                effective.key_path.clone(),
                "-o".into(),
                "IdentitiesOnly=yes".into(),
            ]);
        }
        if !effective.config_path.is_empty() {
            args.extend(["-F".into(), effective.config_path.clone()]);
        }
        args.extend(["--".into(), host.clone()]);
        command.args(&args);
        if let Ok(bytes) = run_command_timeout(
            &mut command,
            "",
            &args,
            128 * 1024,
            Some(&guard.job.cancel),
            None,
            5,
        ) {
            let mut entry = HashMap::from([("host".into(), host)]);
            for line in String::from_utf8_lossy(&bytes).lines() {
                if let Some((key, value)) = line.split_once(' ') {
                    if ["hostname", "user", "port", "identityfile", "proxyjump"].contains(&key) {
                        let current = entry.entry(key.to_owned()).or_insert_with(String::new);
                        if !current.is_empty() {
                            current.push('\n');
                        }
                        current.push_str(value);
                    }
                }
            }
            hosts.push(entry);
        }
    }
    let mut command = proc::command("ssh-add");
    let args = strings(&["-l"]);
    command.args(&args);
    let keys = run_command_timeout(
        &mut command,
        "",
        &args,
        64 * 1024,
        Some(&guard.job.cancel),
        None,
        5,
    )
    .map(|bytes| {
        String::from_utf8_lossy(&bytes)
            .lines()
            .take(64)
            .map(String::from)
            .collect()
    })
    .unwrap_or_default();
    if guard.job.cancel.load(Ordering::Relaxed) {
        return Err(AppError::c("git.readCancelled"));
    }
    Ok(SshInfo {
        config_path: config_path.to_string_lossy().into_owned(),
        global: SshCommandInfo {
            paths: ssh_paths(&global_command),
            command: global_command,
        },
        effective_command,
        environment_override: std::env::var_os("GIT_SSH_COMMAND").is_some()
            || std::env::var_os("GIT_SSH").is_some(),
        keys,
        hosts,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn credential_store_inventory_reads_all_hosts_without_exposing_secrets() {
        let repo = super::super::git_test_repo::TestRepo::new();
        let store = repo.root.join("credentials");
        std::fs::write(&store, "https://alice:test-secret@github.com\nhttps://bob:other-secret@gitlab.com/team/repo\ninvalid\n").unwrap();
        let helpers = [format!("store --file {}", quote_command(&store))];
        let accounts = stored_account_sources(&helpers, &AtomicBool::new(false)).unwrap();
        assert_eq!(accounts.len(), 2);
        assert_eq!(accounts[0].username, "alice");
        let json = serde_json::to_string(&accounts).unwrap();
        assert!(!json.contains("secret"));
        assert!(json.contains("github.com") && json.contains("gitlab.com"));
    }
    #[test]
    fn global_helpers_include_apple_builtin_and_preserve_chain_resets() {
        let values = global_helper_values("unknown\tosxkeychain\nglobal\tstore\nlocal\tproject-helper\nworktree\tprivate-helper\n");
        assert_eq!(values, "osxkeychain\nstore");
        assert_eq!(
            global_helper_values("unknown\tosxkeychain\nglobal\t\nglobal\tstore\n"),
            "osxkeychain\n\nstore"
        );
    }
    #[test]
    fn ssh_paths_quote_literals_and_preserve_windows_paths() {
        let paths = SshPaths {
            key_path: r"C:\Users\test\.ssh\key ' literal $(command)".into(),
            config_path: "/tmp/ssh config".into(),
        };
        assert_eq!(ssh_paths(&ssh_command(&paths)), Some(paths));
        assert_eq!(
            ssh_paths(r#"ssh -i "C:\Users\test\.ssh\id_ed25519""#)
                .unwrap()
                .key_path,
            r"C:\Users\test\.ssh\id_ed25519"
        );
        assert!(ssh_paths("ssh -i $HOME/key").is_none());
        assert!(ssh_paths("custom-client -i key").is_none());
    }
    #[test]
    fn ssh_key_selection_uses_metadata_and_only_changes_its_git_key() {
        let repo = super::super::git_test_repo::TestRepo::new();
        let key = repo.root.join("key ' literal $(command)");
        std::fs::write(&key, [0xff, 0x00]).unwrap();
        let paths = SshPaths {
            key_path: key.to_string_lossy().into_owned(),
            config_path: String::new(),
        };
        assert!(checked_ssh_path(&paths.key_path).is_ok());
        assert!(checked_ssh_path(repo.path()).is_err());
        assert!(checked_ssh_path("relative/key").is_err());
        repo.git(&["config", "--local", "unrelated.setting", "keep"]);
        save_ssh_paths(Some(repo.path()), "local", paths, "").unwrap();
        let value = repo
            .git(&["config", "--local", "--get", "core.sshCommand"])
            .trim_end()
            .to_owned();
        assert_eq!(ssh_paths(&value).unwrap().key_path, key.to_string_lossy());
        assert_eq!(
            repo.git(&["config", "--local", "--get", "unrelated.setting"])
                .trim(),
            "keep"
        );
        assert_eq!(
            save_ssh_paths(Some(repo.path()), "local", SshPaths::default(), "stale")
                .unwrap_err()
                .code,
            "git.sshConfigChanged"
        );
        save_ssh_paths(Some(repo.path()), "local", SshPaths::default(), &value).unwrap();
        assert_eq!(
            ssh_scope_value(Some(repo.path()), "local", None).unwrap(),
            ""
        );
    }
    #[test]
    fn credentials_are_not_embedded_in_urls_or_command_arguments() {
        let url = http_url("https://name:secret@example.invalid/repo.git?token=secret").unwrap();
        assert_eq!(url.password(), None);
        assert_eq!(url.query(), None);
        assert!(credential_input(&url, Some("name\npassword=bad"), None).is_err());
        assert!(http_url("ssh://example.invalid/repo").is_err());
    }
    #[test]
    fn editable_keys_stay_within_alias_helper_and_url_configuration() {
        for key in [
            "alias.cm",
            "alias.br",
            "credential.helper",
            "url.https://.insteadOf",
        ] {
            assert!(editable_key(key));
        }
        for key in [
            "core.hooksPath",
            "include.path",
            "alias.",
            "alias.invalid name",
            "url.https://\ncommand.insteadOf",
        ] {
            assert!(!editable_key(key));
        }
    }
    #[test]
    fn literal_alias_and_rewrite_writes_preserve_unrelated_git_configuration() {
        let repo = super::super::git_test_repo::TestRepo::new();
        repo.git(&["config", "--local", "alias.br", "branch"]);
        repo.git(&[
            "config",
            "--local",
            "--replace-all",
            "--",
            "alias.cm",
            "commit",
        ]);
        repo.git(&[
            "config",
            "--local",
            "--add",
            "--",
            "url.https://.insteadOf",
            "git://",
        ]);
        repo.git(&[
            "config",
            "--local",
            "--add",
            "--",
            "url.https://.insteadOf",
            "old://",
        ]);
        repo.git(&[
            "config",
            "--local",
            "--fixed-value",
            "--unset-all",
            "--",
            "url.https://.insteadOf",
            "git://",
        ]);
        assert_eq!(
            repo.git(&["config", "--local", "--get", "alias.br"]).trim(),
            "branch"
        );
        assert_eq!(
            repo.git(&["config", "--local", "--get", "alias.cm"]).trim(),
            "commit"
        );
        assert_eq!(
            repo.git(&["config", "--local", "--get-all", "url.https://.insteadOf"])
                .trim(),
            "old://"
        );
    }
    #[test]
    fn account_records_are_bounded_persistent_and_contain_no_secret() {
        let repo = super::super::git_test_repo::TestRepo::new();
        let path = repo.root.join("accounts.json");
        remember_account(
            &path,
            AccountRecord {
                url: "https://example.invalid/repo".into(),
                username: "user".into(),
            },
            false,
        )
        .unwrap();
        assert_eq!(account_records(&path).unwrap()[0].username, "user");
        let raw = std::fs::read_to_string(&path).unwrap();
        assert!(!raw.contains("password"));
        assert!(!raw.contains("token"));
        remember_account(
            &path,
            AccountRecord {
                url: "https://example.invalid/repo".into(),
                username: "user".into(),
            },
            true,
        )
        .unwrap();
        assert!(account_records(&path).unwrap().is_empty());
    }
    #[test]
    fn connection_askpass_handles_only_credential_prompts() {
        assert_eq!(
            credential_response("Username for https://host", "user", "secret"),
            Some("user".into())
        );
        assert_eq!(
            credential_response("Password for https://host", "user", "secret"),
            Some("secret".into())
        );
        assert_eq!(
            credential_response("Password for https://host/username", "user", "secret"),
            Some("secret".into())
        );
        assert_eq!(credential_response("Run a command", "user", "secret"), None);
    }
}
