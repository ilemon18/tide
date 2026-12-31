//! Local agent CLI discovery.
//!
//! A GUI app on macOS does not inherit the login shell's PATH or environment. Discovery merges
//! both PATHs, honors explicit CLI path overrides, and selects the newest versioned supported CLI.

use std::collections::HashMap;
use std::ffi::OsString;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use semver::Version;

use crate::toolpath;

pub struct ProviderSpec {
    pub id: &'static str,
    pub name: &'static str,
    pub binaries: &'static [&'static str],
    /// Only these speak the CLI protocol Tide implements end to end
    pub supported: bool,
}

pub const PROVIDERS: &[ProviderSpec] = &[
    ProviderSpec { id: "claude", name: "Claude Code", binaries: &["claude"], supported: true },
    ProviderSpec { id: "codex", name: "Codex", binaries: &["codex"], supported: true },
    ProviderSpec { id: "gemini", name: "Gemini CLI", binaries: &["gemini"], supported: false },
    ProviderSpec { id: "cursor", name: "Cursor Agent", binaries: &["cursor-agent"], supported: false },
    ProviderSpec { id: "opencode", name: "OpenCode", binaries: &["opencode"], supported: false },
    ProviderSpec { id: "qwen", name: "Qwen Code", binaries: &["qwen"], supported: false },
    ProviderSpec { id: "goose", name: "Goose", binaries: &["goose"], supported: false },
    ProviderSpec { id: "copilot", name: "GitHub Copilot", binaries: &["copilot"], supported: false },
    ProviderSpec { id: "aider", name: "Aider", binaries: &["aider"], supported: false },
    ProviderSpec { id: "crush", name: "Crush", binaries: &["crush"], supported: false },
    ProviderSpec { id: "amp", name: "Amp", binaries: &["amp"], supported: false },
    ProviderSpec { id: "droid", name: "Droid", binaries: &["droid"], supported: false },
];

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentProviderInfo {
    pub id: String,
    pub name: String,
    pub command: Option<String>,
    pub version: Option<String>,
    pub supports_fork: bool,
    pub installed: bool,
    pub supported: bool,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentModelInfo {
    pub id: String,
    pub label: String,
    pub efforts: Vec<String>,
    pub default_effort: String,
    /// Codex reports each catalog model's raw context window; Claude's CLI catalog does not.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context_window: Option<u64>,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentCatalog {
    pub provider: String,
    pub models: Vec<AgentModelInfo>,
    /// Levels reported for the CLI default model, or provider fallback if unknown.
    pub efforts: Vec<String>,
    pub default_model: String,
}

static SCAN: Mutex<Option<Vec<AgentProviderInfo>>> = Mutex::new(None);
static CATALOGS: Mutex<Option<HashMap<String, (Instant, AgentCatalog)>>> = Mutex::new(None);
static LOGIN_SHELL_ENV: Mutex<Option<LoginShellEnvironment>> = Mutex::new(None);
const CATALOG_TTL: Duration = Duration::from_secs(300);
const MAX_CATALOG_BYTES: usize = 8 * 1024 * 1024;
const LOGIN_SHELL_TIMEOUT: Duration = Duration::from_secs(2);
const LOGIN_ENV_START: &str = "__TIDE_AGENT_ENV_2C783D8B_BEGIN__";
const LOGIN_ENV_END: &str = "__TIDE_AGENT_ENV_2C783D8B_END__";
const LOGIN_ENV_FIELDS: &[&str] = &[
    "PATH",
    "OPENAI_API_KEY",
    "OPENAI_BASE_URL",
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "CODEX_HOME",
    "CODEX_CLI_PATH",
    "CLAUDE_CONFIG_DIR",
    "CLAUDE_CLI_PATH",
    "OPENAI_ORG_ID",
    "OPENAI_PROJECT_ID",
    "CODEX_API_KEY",
    "ANTHROPIC_CUSTOM_HEADERS",
    "ANTHROPIC_MODEL",
    "CLAUDE_CODE_API_KEY_HELPER",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX",
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
    "AWS_SESSION_TOKEN",
    "AWS_PROFILE",
    "AWS_CONFIG_FILE",
    "AWS_SHARED_CREDENTIALS_FILE",
    "AWS_REGION",
    "AWS_DEFAULT_REGION",
    "AWS_BEARER_TOKEN_BEDROCK",
    "AWS_CA_BUNDLE",
    "AWS_ENDPOINT_URL",
    "AWS_ENDPOINT_URL_BEDROCK",
    "ANTHROPIC_VERTEX_PROJECT_ID",
    "CLOUD_ML_REGION",
    "GOOGLE_APPLICATION_CREDENTIALS",
    "GOOGLE_CLOUD_PROJECT",
    "GOOGLE_CLOUD_QUOTA_PROJECT",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "ALL_PROXY",
    "NO_PROXY",
    "http_proxy",
    "https_proxy",
    "all_proxy",
    "no_proxy",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "NODE_EXTRA_CA_CERTS",
];
const LOGIN_ENV_SCRIPT: &str = concat!(
    "printf '__TIDE_AGENT_ENV_2C783D8B_BEGIN__'; ",
    "printf '%s\\0' \"$PATH\" \"${OPENAI_API_KEY-}\" \"${OPENAI_BASE_URL-}\" ",
    "\"${ANTHROPIC_API_KEY-}\" \"${ANTHROPIC_AUTH_TOKEN-}\" ",
    "\"${CLAUDE_CODE_OAUTH_TOKEN-}\" \"${ANTHROPIC_BASE_URL-}\" ",
    "\"${CODEX_HOME-}\" \"${CODEX_CLI_PATH-}\" ",
    "\"${CLAUDE_CONFIG_DIR-}\" \"${CLAUDE_CLI_PATH-}\" ",
    "\"${OPENAI_ORG_ID-}\" \"${OPENAI_PROJECT_ID-}\" ",
    "\"${CODEX_API_KEY-}\" \"${ANTHROPIC_CUSTOM_HEADERS-}\" ",
    "\"${ANTHROPIC_MODEL-}\" \"${CLAUDE_CODE_API_KEY_HELPER-}\" ",
    "\"${CLAUDE_CODE_USE_BEDROCK-}\" \"${CLAUDE_CODE_USE_VERTEX-}\" ",
    "\"${AWS_ACCESS_KEY_ID-}\" \"${AWS_SECRET_ACCESS_KEY-}\" ",
    "\"${AWS_SESSION_TOKEN-}\" \"${AWS_PROFILE-}\" \"${AWS_CONFIG_FILE-}\" ",
    "\"${AWS_SHARED_CREDENTIALS_FILE-}\" \"${AWS_REGION-}\" \"${AWS_DEFAULT_REGION-}\" ",
    "\"${AWS_BEARER_TOKEN_BEDROCK-}\" \"${AWS_CA_BUNDLE-}\" ",
    "\"${AWS_ENDPOINT_URL-}\" \"${AWS_ENDPOINT_URL_BEDROCK-}\" ",
    "\"${ANTHROPIC_VERTEX_PROJECT_ID-}\" ",
    "\"${CLOUD_ML_REGION-}\" \"${GOOGLE_APPLICATION_CREDENTIALS-}\" ",
    "\"${GOOGLE_CLOUD_PROJECT-}\" \"${GOOGLE_CLOUD_QUOTA_PROJECT-}\" ",
    "\"${HTTP_PROXY-}\" \"${HTTPS_PROXY-}\" \"${ALL_PROXY-}\" \"${NO_PROXY-}\" ",
    "\"${http_proxy-}\" \"${https_proxy-}\" \"${all_proxy-}\" \"${no_proxy-}\" ",
    "\"${SSL_CERT_FILE-}\" \"${SSL_CERT_DIR-}\" \"${NODE_EXTRA_CA_CERTS-}\"; ",
    "printf '__TIDE_AGENT_ENV_2C783D8B_END__'"
);

#[derive(Clone, Default)]
struct LoginShellEnvironment {
    path: Option<OsString>,
    values: HashMap<String, OsString>,
}

struct CapturedStream {
    bytes: Vec<u8>,
    truncated: bool,
}

struct CapturedOutput {
    stdout: String,
    stderr: String,
    success: bool,
}

/// Drain a child pipe while retaining only a bounded prefix. Keeping the reader alive after the cap
/// avoids deadlocking a CLI that writes a large diagnostic or model catalog.
fn read_capped<R: Read>(mut stream: R) -> CapturedStream {
    let mut bytes = Vec::new();
    let mut chunk = [0u8; 16384];
    let mut truncated = false;
    loop {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                let remaining = MAX_CATALOG_BYTES.saturating_sub(bytes.len());
                let keep = n.min(remaining);
                bytes.extend_from_slice(&chunk[..keep]);
                truncated |= keep < n;
            }
            Err(ref error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => break,
        }
    }
    CapturedStream { bytes, truncated }
}

fn read_pipe<R: Read + Send + 'static>(stream: R) -> mpsc::Receiver<CapturedStream> {
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(read_capped(stream));
    });
    rx
}

/// Run a program, drain stdout and stderr concurrently, and give up after `timeout`.
fn run_capture_command(mut command: Command, timeout: Duration) -> Option<CapturedOutput> {
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .ok()?;
    let stdout = read_pipe(child.stdout.take()?);
    let stderr = read_pipe(child.stderr.take()?);

    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(Duration::from_millis(15));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    };
    let stdout = stdout.recv_timeout(Duration::from_secs(2)).ok()?;
    let stderr = stderr.recv_timeout(Duration::from_secs(2)).ok()?;
    if stdout.truncated || stderr.truncated {
        return None;
    }
    Some(CapturedOutput {
        stdout: String::from_utf8_lossy(&stdout.bytes).into_owned(),
        stderr: String::from_utf8_lossy(&stderr.bytes).into_owned(),
        success: status.success(),
    })
}

fn run_capture(program: &Path, args: &[String], timeout: Duration) -> Option<CapturedOutput> {
    run_capture_command(build_command(program, args), timeout)
}

fn run_capture_for_agent(program: &Path, args: &[String], timeout: Duration) -> Option<CapturedOutput> {
    let mut command = build_command(program, args);
    configure_agent_environment(&mut command);
    run_capture_command(command, timeout)
}

/// Capture a successful Codex CLI read using the same GUI/login-shell environment as a turn.
/// The login-shell bootstrap itself deliberately uses the plain capture path to avoid recursion.
pub fn run_agent_cli_stdout(program: &Path, args: &[String], timeout: Duration) -> Option<String> {
    let output = run_capture_for_agent(program, args, timeout)?;
    output.success.then_some(output.stdout)
}

pub fn build_command(program: &Path, args: &[String]) -> Command {
    toolpath::build_command(program, args)
}

fn parse_login_shell_environment(output: &str) -> Option<LoginShellEnvironment> {
    let start = output.rfind(LOGIN_ENV_START)? + LOGIN_ENV_START.len();
    let payload = output[start..].split_once(LOGIN_ENV_END)?.0;
    let values: Vec<&str> = payload.split_terminator('\0').collect();
    if values.len() != LOGIN_ENV_FIELDS.len() {
        return None;
    }
    let mut environment = LoginShellEnvironment::default();
    for (key, value) in LOGIN_ENV_FIELDS.iter().zip(values) {
        if value.is_empty() {
            continue;
        }
        let value = OsString::from(value);
        if *key == "PATH" {
            environment.path = Some(value.clone());
        }
        environment.values.insert((*key).to_string(), value);
    }
    Some(environment)
}

fn read_login_shell_environment() -> Option<LoginShellEnvironment> {
    #[cfg(windows)]
    {
        Some(LoginShellEnvironment::default())
    }
    #[cfg(not(windows))]
    {
        let mut shells: Vec<PathBuf> = std::env::var_os("SHELL")
            .filter(|value| !value.is_empty())
            .map(PathBuf::from)
            .into_iter()
            .collect();
        shells.extend([PathBuf::from("/bin/zsh"), PathBuf::from("/bin/bash")]);
        let mut seen = std::collections::HashSet::new();
        for shell in shells {
            if !seen.insert(shell.clone()) || !toolpath::executable(&shell) {
                continue;
            }
            let args = vec![
                "-i".to_string(),
                "-l".to_string(),
                "-c".to_string(),
                LOGIN_ENV_SCRIPT.to_string(),
            ];
            if let Some(output) = run_capture(&shell, &args, LOGIN_SHELL_TIMEOUT) {
                if output.success {
                    if let Some(environment) = parse_login_shell_environment(&output.stdout) {
                        return Some(environment);
                    }
                }
            }
        }
        None
    }
}

fn login_shell_environment(force: bool) -> LoginShellEnvironment {
    let mut cached = LOGIN_SHELL_ENV.lock();
    if !force {
        if let Some(environment) = cached.as_ref() {
            return environment.clone();
        }
    }
    let environment = read_login_shell_environment().unwrap_or_default();
    *cached = Some(environment.clone());
    environment
}

/// Only fill missing app-process values from the user's interactive login shell. This is the
/// environment Tide normally misses when opened from Finder/Dock; values never enter logs.
pub fn login_shell_environment_overrides() -> Vec<(String, String)> {
    let shell = login_shell_environment(false);
    LOGIN_ENV_FIELDS
        .iter()
        .filter_map(|name| {
            if matches!(*name, "PATH" | "CODEX_CLI_PATH" | "CLAUDE_CLI_PATH") {
                return None;
            }
            if std::env::var_os(name).is_some_and(|value| !value.is_empty()) {
                return None;
            }
            let value = shell.values.get(*name)?;
            (!value.is_empty()).then(|| ((*name).to_string(), value.to_string_lossy().into_owned()))
        })
        .collect()
}

/// A custom Codex home is also where user skills and CLI configuration live.
pub fn configured_codex_home() -> Option<PathBuf> {
    std::env::var_os("CODEX_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            login_shell_environment(false)
                .values
                .get("CODEX_HOME")
                .filter(|value| !value.is_empty())
                .map(PathBuf::from)
        })
}

/// Claude Code uses a configurable user directory; its skills picker must follow the same value.
pub fn configured_claude_config_dir() -> Option<PathBuf> {
    std::env::var_os("CLAUDE_CONFIG_DIR")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            login_shell_environment(false)
                .values
                .get("CLAUDE_CONFIG_DIR")
                .filter(|value| !value.is_empty())
                .map(PathBuf::from)
        })
}

fn executable_candidates(spec: &ProviderSpec, shell: &LoginShellEnvironment) -> Vec<PathBuf> {
    let override_name = match spec.id {
        "codex" => Some("CODEX_CLI_PATH"),
        "claude" => Some("CLAUDE_CLI_PATH"),
        _ => None,
    };
    if let Some(name) = override_name {
        for value in [std::env::var_os(name), shell.values.get(name).cloned()]
            .into_iter()
            .flatten()
        {
            let path = PathBuf::from(value);
            if toolpath::executable(&path) {
                return vec![path];
            }
        }
    }

    let mut dirs = Vec::new();
    if let Some(path) = shell.path.as_ref() {
        dirs.extend(std::env::split_paths(path).filter(|dir| !dir.as_os_str().is_empty()));
    }
    dirs.extend(toolpath::search_dirs().into_iter().filter(|dir| !dir.as_os_str().is_empty()));
    let mut unique_dirs = Vec::new();
    for dir in dirs {
        if !unique_dirs.contains(&dir) {
            unique_dirs.push(dir);
        }
    }

    let mut candidates = Vec::new();
    let mut identities = std::collections::HashSet::new();
    let mut push = |candidate: PathBuf| {
        if !toolpath::executable(&candidate) {
            return;
        }
        // Deduplicate symlink aliases without replacing the original path. Volta and other shims
        // can depend on the invoked basename, so the canonical target must not be launched.
        let identity = std::fs::canonicalize(&candidate).unwrap_or_else(|_| candidate.clone());
        if identities.insert(identity) {
            candidates.push(candidate);
        }
    };
    for binary in spec.binaries {
        for dir in &unique_dirs {
            #[cfg(windows)]
            for suffix in [".exe", ".cmd", ".bat", ""] {
                push(dir.join(format!("{binary}{suffix}")));
            }
            #[cfg(not(windows))]
            push(dir.join(*binary));
        }
    }
    #[cfg(target_os = "macos")]
    if spec.id == "codex" {
        let relative = Path::new(
            "Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
        );
        push(Path::new("/Applications/ChatGPT.app").join(relative));
        if let Some(home) = crate::paths::home_dir() {
            push(home.join("Applications/ChatGPT.app").join(relative));
        }
    }
    drop(push);
    candidates
}

fn parse_version(line: &str) -> Option<Version> {
    line.split_whitespace().find_map(|token| {
        let token = token.trim_matches(|character: char| {
            !character.is_ascii_alphanumeric() && !matches!(character, '.' | '-' | '+')
        });
        let token = token.strip_prefix('v').unwrap_or(token);
        Version::parse(token).ok()
    })
}

fn probe_version(program: &Path) -> Option<String> {
    let output = run_capture_for_agent(
        program,
        &["--version".to_string()],
        Duration::from_millis(2000),
    )?;
    if !output.success {
        return None;
    }
    let combined = format!("{}\n{}", output.stdout, output.stderr);
    combined
        .lines()
        .map(str::trim)
        .find(|line| parse_version(line).is_some())
        .map(str::to_string)
}

fn newest_versioned_candidate(
    candidates: impl IntoIterator<Item = (PathBuf, String)>,
) -> Option<(PathBuf, String)> {
    let mut selected: Option<(Version, PathBuf, String)> = None;
    for (candidate, display_version) in candidates {
        let Some(parsed_version) = parse_version(&display_version) else {
            continue;
        };
        if selected
            .as_ref()
            .is_none_or(|(current, _, _)| parsed_version > *current)
        {
            selected = Some((parsed_version, candidate, display_version));
        }
    }
    selected.map(|(_, path, version)| (path, version))
}

/// PATH for the agent child: the GUI app inherits a minimal PATH on macOS, so an agent's
/// own Bash tool would not find pnpm/node/git installed under volta or Homebrew.
pub fn augmented_path() -> Option<std::ffi::OsString> {
    let shell = login_shell_environment(false);
    let mut dirs: Vec<PathBuf> = shell
        .path
        .as_ref()
        .map(|path| std::env::split_paths(path).filter(|dir| !dir.as_os_str().is_empty()).collect())
        .unwrap_or_else(Vec::new);
    if let Some(current_path) = toolpath::augmented_path() {
        for dir in std::env::split_paths(&current_path).filter(|dir| !dir.as_os_str().is_empty()) {
            if !dirs.contains(&dir) {
                dirs.push(dir);
            }
        }
    }
    std::env::join_paths(dirs).ok()
}

/// Apply the merged GUI/login-shell environment to any supported agent CLI process.
pub fn configure_agent_environment(command: &mut Command) {
    if let Some(path) = augmented_path() {
        command.env("PATH", path);
    }
    for (name, value) in login_shell_environment_overrides() {
        command.env(name, value);
    }
}


pub fn scan(force: bool) -> Vec<AgentProviderInfo> {
    let mut cache = SCAN.lock();
    if !force {
        if let Some(known) = cache.as_ref() {
            return known.clone();
        }
    }
    let shell = login_shell_environment(force);
    let mut out = Vec::with_capacity(PROVIDERS.len());
    for spec in PROVIDERS {
        let candidates = executable_candidates(spec, &shell);
        let mut found = candidates.first().cloned();
        let mut version = None;
        // Probe every candidate for supported providers. A GUI PATH can contain an older shim
        // before the CLI the user actually keeps current, and that older CLI may reject config.
        if spec.supported {
            let probed = candidates.into_iter().filter_map(|candidate| {
                let version = probe_version(&candidate)?;
                Some((candidate, version))
            });
            if let Some((path, display_version)) = newest_versioned_candidate(probed) {
                found = Some(path);
                version = Some(display_version);
            }
        }
        out.push(AgentProviderInfo {
            id: spec.id.to_string(),
            name: spec.name.to_string(),
            command: found.as_ref().map(|p| p.to_string_lossy().to_string()),
            version,
            installed: found.is_some(),
            supported: spec.supported,
            supports_fork: found.as_ref().is_some_and(|path| supports_fork(path, spec.id)),
        });
    }
    *cache = Some(out.clone());
    drop(cache);
    if force {
        *CATALOGS.lock() = None;
    }
    out
}

pub fn installed(id: &str) -> Option<AgentProviderInfo> {
    scan(false).into_iter().find(|p| p.id == id && p.installed)
}

const CLAUDE_FALLBACK_EFFORTS: &[&str] = &["low", "medium", "high", "xhigh", "max"];

fn claude_fallback() -> AgentCatalog {
    // An unavailable catalog must not look like a successful discovery that removed models.
    let efforts = CLAUDE_FALLBACK_EFFORTS.iter().map(|s| s.to_string()).collect();
    AgentCatalog { provider: "claude".into(), models: Vec::new(), efforts, default_model: String::new() }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClaudeModelCapability {
    value: String,
    display_name: String,
    #[serde(default)]
    resolved_model: String,
    #[serde(default)]
    supports_effort: Option<bool>,
    #[serde(default)]
    supported_effort_levels: Option<Vec<String>>,
}

fn claude_model_efforts(model: &ClaudeModelCapability) -> Vec<String> {
    if model.supports_effort == Some(false) { return Vec::new(); }
    let mut levels = Vec::new();
    if let Some(reported) = &model.supported_effort_levels {
        for level in reported {
            if !level.is_empty() && !levels.contains(level) { levels.push(level.clone()); }
        }
    } else if model.supports_effort == Some(true) {
        levels = CLAUDE_FALLBACK_EFFORTS.iter().map(|s| s.to_string()).collect();
    }
    levels
}

fn catalog_from_claude(capabilities: Vec<ClaudeModelCapability>) -> Option<AgentCatalog> {
    let default = capabilities.iter().find(|model| model.value == "default");
    let efforts = default.map(claude_model_efforts).unwrap_or_default();
    let default_model = default.and_then(|entry| {
        capabilities.iter().find(|model| model.value != "default"
            && !entry.resolved_model.is_empty() && model.resolved_model == entry.resolved_model)
    }).map(|entry| entry.value.clone()).unwrap_or_default();
    let models: Vec<_> = capabilities.into_iter().filter(|model| model.value != "default" && !model.value.is_empty())
        .map(|model| {
            let efforts = claude_model_efforts(&model);
            AgentModelInfo { id: model.value, label: model.display_name, efforts,
                default_effort: String::new(), context_window: None }
        }).collect();
    if models.is_empty() { return None; }
    Some(AgentCatalog { provider: "claude".into(), models, efforts, default_model })
}

fn claude_catalog() -> AgentCatalog {
    let Some(command) = installed("claude").and_then(|info| info.command) else { return claude_fallback(); };
    let args: Vec<String> = ["-p", "--verbose", "--input-format", "stream-json", "--output-format",
        "stream-json", "--no-session-persistence", "--setting-sources", "user",
        "--strict-mcp-config", "--mcp-config", r#"{"mcpServers":{}}"#,
        "--settings", r#"{"disableAllHooks":true}"#, "--tools", ""].iter().map(|arg| (*arg).into()).collect();
    probe_agent_json(Path::new(&command), &args, |mut input, mut reader| {
        send_json(&mut input, serde_json::json!({"type":"control_request","request_id":"tide-catalog",
            "request":{"subtype":"initialize","hooks":null}}))?;
        let mut line = String::new();
        loop {
            line.clear();
            if reader.read_line(&mut line).ok()? == 0 { return None; }
            let Ok(value) = serde_json::from_str::<serde_json::Value>(&line) else { continue; };
            if value["type"] == "control_response" && value["response"]["request_id"] == "tide-catalog" {
                if value["response"]["subtype"] != "success" { return None; }
                return serde_json::from_value(value["response"]["response"]["models"].clone()).ok();
            }
        }
    }).and_then(catalog_from_claude).unwrap_or_else(claude_fallback)
}

#[derive(serde::Deserialize)]
struct DebugEffort {
    #[serde(default)]
    effort: String,
}

#[derive(serde::Deserialize)]
struct DebugModel {
    #[serde(default)]
    slug: String,
    #[serde(default)]
    display_name: String,
    #[serde(default)]
    context_window: Option<u64>,
    #[serde(default)]
    visibility: Option<String>,
    #[serde(default)]
    supported_reasoning_levels: Vec<DebugEffort>,
    #[serde(default)]
    default_reasoning_level: String,
}

#[derive(serde::Deserialize)]
struct DebugCatalog {
    models: Vec<DebugModel>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ServerModel {
    id: String,
    display_name: String,
    #[serde(default)]
    hidden: bool,
    #[serde(default)]
    is_default: bool,
    supported_reasoning_efforts: Vec<ServerEffort>,
    default_reasoning_effort: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ServerEffort {
    reasoning_effort: String,
}

#[derive(serde::Deserialize)]
struct ServerModelPage {
    data: Vec<ServerModel>,
}

// Run a catalog-only handshake; never send a user prompt or start a turn.
// Bound total output, elapsed time and the child process tree lifetime.
fn probe_agent_json<T: Send + 'static>(
    program: &Path, args: &[String],
    probe: impl FnOnce(std::process::ChildStdin, BufReader<std::io::Take<std::process::ChildStdout>>) -> Option<T> + Send + 'static,
) -> Option<T> {
    let mut command = build_command(program, args);
    configure_agent_environment(&mut command);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    let result = (|| {
        let input = child.stdin.take()?;
        let output = child.stdout.take()?;
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let _ = tx.send(probe(input, BufReader::new(output.take(MAX_CATALOG_BYTES as u64))));
        });
        rx.recv_timeout(Duration::from_secs(15)).ok().flatten()
    })();
    crate::commands::git_actions::kill_process_tree(&mut child);
    result
}

fn send_json(input: &mut impl Write, value: serde_json::Value) -> Option<()> {
    writeln!(input, "{value}").ok()?;
    input.flush().ok()
}

fn read_server_catalog(program: &Path) -> Option<ServerModelPage> {
    let args = ["app-server".into(), "--listen".into(), "stdio://".into()];
    probe_agent_json(program, &args, |mut input, mut reader| {
        send_json(&mut input, serde_json::json!({"id":1,"method":"initialize","params":{
            "clientInfo":{"name":"tide-model-catalog","title":"Tide","version":env!("CARGO_PKG_VERSION")},
            "capabilities":{"experimentalApi":true}}}))?;
        read_rpc_result(&mut reader, 1)?;
        send_json(&mut input, serde_json::json!({"method":"initialized"}))?;
        send_json(&mut input, serde_json::json!({"id":2,"method":"model/list","params":{"limit":100,"includeHidden":false}}))?;
        serde_json::from_value(read_rpc_result(&mut reader, 2)?).ok()
    })
}

fn read_rpc_result(reader: &mut impl BufRead, id: u64) -> Option<serde_json::Value> {
    let mut line = String::new();
    loop {
        line.clear();
        if reader.read_line(&mut line).ok()? == 0 { return None; }
        let Ok(value) = serde_json::from_str::<serde_json::Value>(&line) else { continue; };
        if value["id"].as_u64() == Some(id) {
            return value.get("result").cloned();
        }
    }
}

fn catalog_from_server(page: ServerModelPage, debug: Option<&DebugCatalog>) -> Option<AgentCatalog> {
    let mut default_model = String::new();
    let mut models = Vec::new();
    for model in page.data {
        if model.id.is_empty() || model.hidden { continue; }
        if model.is_default { default_model = model.id.clone(); }
        let context_window = debug.and_then(|catalog| catalog.models.iter()
            .find(|item| item.slug == model.id)).and_then(|item| catalog_context_window(item.context_window));
        let mut efforts = Vec::new();
        for level in model.supported_reasoning_efforts {
            if !level.reasoning_effort.is_empty() && !efforts.contains(&level.reasoning_effort) {
                efforts.push(level.reasoning_effort);
            }
        }
        models.push(AgentModelInfo {
            label: if model.display_name.is_empty() { model.id.clone() } else { model.display_name },
            id: model.id,
            efforts,
            default_effort: model.default_reasoning_effort,
            context_window,
        });
    }
    if models.is_empty() { return None; }
    let efforts = models.iter().find(|model| model.id == default_model)
        .map(|model| model.efforts.clone()).unwrap_or_else(|| codex_fallback().efforts);
    Some(AgentCatalog { provider: "codex".into(), models, efforts, default_model })
}

const CODEX_FALLBACK_EFFORTS: &[&str] = &["low", "medium", "high", "xhigh"];

fn codex_fallback() -> AgentCatalog {
    AgentCatalog {
        provider: "codex".into(),
        models: Vec::new(),
        efforts: CODEX_FALLBACK_EFFORTS
            .iter()
            .map(|effort| effort.to_string())
            .collect(),
        default_model: String::new(),
    }
}

fn codex_catalog() -> AgentCatalog {
    let Some(info) = installed("codex") else {
        return codex_fallback();
    };
    let Some(command) = info.command else {
        return codex_fallback();
    };
    let output = run_capture_for_agent(
        Path::new(&command),
        &["debug".to_string(), "models".to_string()],
        Duration::from_secs(15),
    );
    let parsed = output
        .filter(|output| output.success)
        .and_then(|output| parse_debug_catalog(&output.stdout).or_else(|| parse_debug_catalog(&output.stderr)));
    // debug/models exposes context windows but not the desktop's default model.
    if let Some(catalog) = read_server_catalog(Path::new(&command))
        .and_then(|page| catalog_from_server(page, parsed.as_ref())) {
        return catalog;
    }
    let Some(parsed) = parsed else { return codex_fallback(); };
    catalog_from_debug(parsed)
}

fn catalog_from_debug(parsed: DebugCatalog) -> AgentCatalog {
    let mut models = Vec::new();
    let mut union: Vec<String> = Vec::new();
    for model in parsed.models {
        if model.slug.is_empty() {
            continue;
        }
        if matches!(model.visibility.as_deref(), Some("hide") | Some("hidden") | Some("none")) {
            continue;
        }
        let mut efforts = Vec::new();
        for level in &model.supported_reasoning_levels {
            if level.effort.is_empty() || efforts.contains(&level.effort) {
                continue;
            }
            efforts.push(level.effort.clone());
            if !union.contains(&level.effort) {
                union.push(level.effort.clone());
            }
        }
        models.push(AgentModelInfo {
            id: model.slug.clone(),
            label: if model.display_name.is_empty() {
                model.slug
            } else {
                model.display_name
            },
            efforts,
            default_effort: model.default_reasoning_level,
            context_window: catalog_context_window(model.context_window),
        });
        if models.len() >= 30 {
            break;
        }
    }

    // A stable, intuitive order: cheap to expensive, unknown levels last.
    let order = ["minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent"];
    union.sort_by_key(|level| {
        order
            .iter()
            .position(|known| *known == level.as_str())
            .unwrap_or(order.len())
    });
    if union.is_empty() {
        union = codex_fallback().efforts;
    }
    AgentCatalog {
        provider: "codex".into(),
        models,
        efforts: union,
        default_model: String::new(),
    }
}

fn parse_debug_catalog(output: &str) -> Option<DebugCatalog> {
    // Wrappers and shell startup files sometimes print a banner before the JSON object, including
    // braces of their own. Bound candidate attempts so malformed CLI output stays cheap to reject.
    output
        .match_indices('{')
        .take(8)
        .find_map(|(start, _)| {
            serde_json::Deserializer::from_str(&output[start..])
                .into_iter::<DebugCatalog>()
                .next()
                .and_then(Result::ok)
        })
}

pub fn catalog(provider: &str, force: bool) -> AgentCatalog {
    let mut cache = CATALOGS.lock();
    let map = cache.get_or_insert_with(HashMap::new);
    if !force {
        if let Some((at, value)) = map.get(provider) {
            if at.elapsed() < CATALOG_TTL {
                return value.clone();
            }
        }
    }
    let catalog = match provider {
        "claude" => claude_catalog(),
        "codex" => codex_catalog(),
        _ => AgentCatalog {
            provider: provider.to_string(),
            models: Vec::new(),
            efforts: Vec::new(),
            default_model: String::new(),
        },
    };
    map.insert(provider.to_string(), (Instant::now(), catalog.clone()));
    catalog
}

/// Probe the installed CLI's help rather than inferring support from its version string.
pub fn supports_fork(program: &Path, provider: &str) -> bool {
    let args: Vec<String> = match provider {
        "codex" => vec!["app-server".into(), "--help".into()],
        "claude" => vec!["--help".into()],
        _ => return false,
    };
    run_capture_for_agent(program, &args, Duration::from_secs(3)).is_some_and(|output| {
        let help = format!("{}\n{}", output.stdout, output.stderr);
        fork_help_supported(provider, &help)
    })
}

fn fork_help_supported(provider: &str, help: &str) -> bool {
    match provider {
        "codex" => help.lines().any(|line| line.trim_start().starts_with("Usage:") && line.contains("app-server")),
        "claude" => help.contains("--fork-session"),
        _ => false,
    }
}

fn catalog_context_window(window: Option<u64>) -> Option<u64> {
    window.filter(|window| crate::agent_providers::valid_context_window(*window))
}

#[cfg(test)]
mod capability_tests {
    use super::{
        catalog_context_window, catalog_from_claude, catalog_from_debug, catalog_from_server, codex_fallback, fork_help_supported, parse_debug_catalog, ServerModelPage,
        parse_login_shell_environment, parse_version, newest_versioned_candidate, DebugCatalog,
        LOGIN_ENV_END, LOGIN_ENV_FIELDS, LOGIN_ENV_SCRIPT, LOGIN_ENV_START,
    };
    use std::path::PathBuf;
    #[test]
    fn fork_requires_the_native_operation_in_help() {
        assert!(fork_help_supported("codex", "Usage: codex app-server [OPTIONS]"));
        assert!(!fork_help_supported("codex", "Usage: codex exec [OPTIONS]"));
        assert!(fork_help_supported("claude", "  --fork-session  Fork the resumed session"));
        assert!(!fork_help_supported("claude", "  --resume <session>"));
    }

    #[test]
    fn codex_catalog_reads_and_filters_the_model_window() {
        let parsed: DebugCatalog = serde_json::from_str(
            r#"{"models":[{"slug":"m","display_name":"M","context_window":1000000},{"slug":"bad","context_window":0}]}"#,
        )
        .expect("catalog");
        assert_eq!(catalog_context_window(parsed.models[0].context_window), Some(1_000_000));
        assert_eq!(catalog_context_window(parsed.models[1].context_window), None);
    }

    #[test]
    fn claude_initialize_keeps_new_models_aliases_and_model_specific_levels() {
        let models = serde_json::from_str(r#"[
          {"value":"default","displayName":"Default","resolvedModel":"opus-new","supportsEffort":true,"supportedEffortLevels":["low","max"]},
          {"value":"opus","displayName":"Opus","resolvedModel":"opus-new","supportsEffort":true,"supportedEffortLevels":["low","max"]},
          {"value":"fable","displayName":"Fable","supportsEffort":true,"supportedEffortLevels":["medium","high","xhigh"]},
          {"value":"haiku","displayName":"Haiku","supportsEffort":false}
        ]"#).unwrap();
        let catalog = catalog_from_claude(models).unwrap();
        assert_eq!(catalog.default_model, "opus");
        assert_eq!(catalog.efforts, ["low", "max"]);
        assert_eq!(catalog.models.len(), 3);
        assert_eq!(catalog.models[1].id, "fable");
        assert_eq!(catalog.models[1].efforts, ["medium", "high", "xhigh"]);
        assert!(catalog.models[2].efforts.is_empty());
    }

    #[test]
    fn server_catalog_preserves_the_official_model_specific_levels_and_default() {
        let page: ServerModelPage = serde_json::from_str(r#"{"data":[
          {"id":"astra","displayName":"Astra","isDefault":true,"hidden":false,
           "supportedReasoningEfforts":[{"reasoningEffort":"low"},{"reasoningEffort":"max"},{"reasoningEffort":"ultra"},{"reasoningEffort":"persistent"}],"defaultReasoningEffort":"low"},
          {"id":"luna","displayName":"Luna","supportedReasoningEfforts":[{"reasoningEffort":"low"},{"reasoningEffort":"max"}],"defaultReasoningEffort":"low"},
          {"id":"internal","displayName":"Internal","hidden":true,"supportedReasoningEfforts":[],"defaultReasoningEffort":"low"}
        ]}"#).expect("model/list");
        let debug = parse_debug_catalog(r#"{"models":[{"slug":"astra","context_window":1000000}]}"#).unwrap();
        let catalog = catalog_from_server(page, Some(&debug)).unwrap();
        assert_eq!(catalog.default_model, "astra");
        assert_eq!(catalog.models.len(), 2);
        assert_eq!(catalog.efforts, ["low", "max", "ultra", "persistent"]);
        assert_eq!(catalog.models[0].context_window, Some(1_000_000));
        assert_eq!(catalog.models[1].efforts, ["low", "max"]);
    }

    #[test]
    fn debug_fallback_hides_internal_models() {
        let parsed = parse_debug_catalog(r#"{"models":[{"slug":"internal","visibility":"hide"},{"slug":"public","visibility":"list"}]}"#).unwrap();
        assert_eq!(catalog_from_debug(parsed).models[0].id, "public");
    }

    #[test]
    fn codex_fallback_does_not_offer_unverified_efforts() {
        let fallback = codex_fallback();
        assert_eq!(
            fallback.efforts,
            vec!["low".to_string(), "medium".to_string(), "high".to_string(), "xhigh".to_string()]
        );
        assert!(!fallback.efforts.iter().any(|effort| effort == "max"));
    }

    #[test]
    fn provider_versions_are_parsed_and_compared_semantically() {
        let older = parse_version("codex-cli 0.134.0").expect("older version");
        let newer = parse_version("codex-cli 0.173.0-alpha.4.1").expect("newer version");
        assert!(newer > older);
        assert_eq!(parse_version("version unavailable"), None);
    }

    #[test]
    fn supported_cli_selection_uses_the_newest_semantic_version() {
        let selected = newest_versioned_candidate([
            (PathBuf::from("/old/codex"), "codex-cli 0.134.0".into()),
            (PathBuf::from("/newer/codex"), "codex-cli 0.173.0-alpha.4.1".into()),
            (PathBuf::from("/latest/codex"), "codex-cli 0.173.0".into()),
        ])
        .expect("versioned CLI candidate");
        assert_eq!(selected.0, PathBuf::from("/latest/codex"));
        assert_eq!(selected.1, "codex-cli 0.173.0");
    }

    #[test]
    fn login_shell_values_are_read_only_from_the_marked_payload() {
        let mut values = vec![String::new(); LOGIN_ENV_FIELDS.len()];
        values[0] = "/home/user/.volta/bin:/usr/bin".into();
        values[1] = "test-openai-key".into();
        values[7] = "/home/user/.codex-custom".into();
        let output = format!(
            "shell startup output {LOGIN_ENV_START}{}\0{LOGIN_ENV_END} ignored tail",
            values.join("\0")
        );
        let environment = parse_login_shell_environment(&output).expect("marked environment");
        assert_eq!(
            environment.path.as_deref().unwrap().to_string_lossy(),
            "/home/user/.volta/bin:/usr/bin"
        );
        assert_eq!(
            environment.values["OPENAI_API_KEY"].to_string_lossy(),
            "test-openai-key"
        );
        assert_eq!(
            environment.values["CODEX_HOME"].to_string_lossy(),
            "/home/user/.codex-custom"
        );
    }

    #[test]
    fn login_shell_capture_fields_stay_aligned_with_its_whitelist() {
        let captured: Vec<&str> = LOGIN_ENV_SCRIPT
            .split('"')
            .filter_map(|part| {
                if part == "$PATH" {
                    Some("PATH")
                } else {
                    part.strip_prefix("${")?.strip_suffix("-}")
                }
            })
            .collect();
        assert_eq!(captured, LOGIN_ENV_FIELDS);
    }

    #[test]
    fn catalog_reader_skips_non_json_braces_in_cli_banners() {
        let parsed = parse_debug_catalog("warning {not json}\n{\"models\":[]} trailing output")
            .expect("catalog after banner");
        assert!(parsed.models.is_empty());
    }
}
