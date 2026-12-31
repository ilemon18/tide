//! Agent turn execution and chat persistence commands.
//!
//! One chat runs at most one turn. The child process is owned here (like PTYs), so closing the
//! window, quitting, disabling the feature or pressing Stop always reaps it.

use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{sync_channel, RecvTimeoutError, SyncSender};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Emitter, Manager, State};

use crate::agent::{self, providers, store, AgentEvent, AgentEventPayload, AgentTurnRequest};
use crate::error::{AppError, AppResult};
use crate::state::AppState;
use crate::commands::secrets;
use crate::menu_bar::{MenuBarQueuedTaskRequest, MenuBarTaskInput, MenuBarTaskKey, MenuBarTaskOutcome};

#[derive(Clone)]
struct TurnEvents {
    app: AppHandle,
    chat_id: String,
    run_id: String,
    sequence: Arc<parking_lot::Mutex<u64>>,
}

impl TurnEvents {
    fn emit(&self, event: AgentEvent) {
        let mut sequence = self.sequence.lock();
        *sequence += 1;
        let _ = self.app.emit(
            "agent:event",
            AgentEventPayload {
                chat_id: self.chat_id.clone(),
                run_id: self.run_id.clone(),
                sequence: *sequence,
                event,
            },
        );
    }
}

/// Four concurrent CLIs is already a lot of CPU/network; more is a foot-gun, not a feature.
const MAX_TURNS: usize = 4;
const MAX_AGENT_DIAGNOSTIC_CHARS: usize = 8192;

// Keep ownership alive through the final snapshot, even when cancellation removes
// the turn from the process map. Never hold this lock during Git or provider I/O.
// Bound retained path evidence even when many short turns overlap one long turn.
const MAX_WRITE_PATHS: usize = 4096;
static WRITERS: parking_lot::Mutex<Vec<Writer>> = parking_lot::Mutex::new(Vec::new());

struct Writer {
    id: uuid::Uuid,
    root: PathBuf,
    exclusive: bool,
    shared: bool,
    attempted: HashSet<PathBuf>,
    claimed: HashSet<PathBuf>,
    excluded: HashSet<PathBuf>,
    overflow: bool,
}

impl Writer {
    fn overlaps(&self, root: &Path) -> bool {
        crate::paths::is_inside(root, &self.root) || crate::paths::is_inside(&self.root, root)
    }
}

struct WriteScope {
    id: uuid::Uuid,
    pending: HashMap<String, String>,
}

/// A retry may only acknowledge the writers present at the time of the decision.
/// A short Git restore is exclusive, so it never offers an override.
#[derive(Debug, serde::Serialize)]
pub struct WriteConflict {
    token: Option<String>,
}

pub(crate) fn exclusive_worktree(root: &Path) -> Option<impl Drop> {
    WriteScope::begin(root, true, None).ok()
}

impl WriteScope {
    fn begin(root: &Path, exclusive: bool, confirmed: Option<&str>) -> Result<Self, WriteConflict> {
        let mut writers = WRITERS.lock();
        let mut ids = Vec::new();
        for peer in writers.iter().filter(|peer| peer.overlaps(root)) {
            if exclusive || peer.exclusive {
                return Err(WriteConflict { token: None });
            }
            ids.push(peer.id.to_string());
        }
        let shared = !ids.is_empty();
        if shared {
            ids.sort_unstable();
            let token = ids.join(",");
            if confirmed != Some(token.as_str()) {
                return Err(WriteConflict { token: Some(token) });
            }
        }
        // Reserve under the same lock as the comparison. A denied attempt must not
        // taint the existing turn's attribution or open a check-then-spawn race.
        for peer in writers.iter_mut().filter(|peer| peer.overlaps(root)) {
            peer.shared = true;
        }
        let id = uuid::Uuid::new_v4();
        writers.push(Writer {
            id, root: root.to_owned(), shared, exclusive, overflow: false,
            attempted: HashSet::new(), claimed: HashSet::new(), excluded: HashSet::new(),
        });
        Ok(Self { id, pending: HashMap::new() })
    }

    fn record(&self, path: &str, completed: bool) {
        if path.is_empty() || Path::new(path).components().any(|c| c == std::path::Component::ParentDir) {
            return;
        }
        let mut writers = WRITERS.lock();
        if let Some(writer) = writers.iter_mut().find(|w| w.id == self.id) {
            let absolute = writer.root.join(path);
            if crate::paths::is_inside(&writer.root, &absolute) {
                if writer.attempted.len() >= MAX_WRITE_PATHS && !writer.attempted.contains(&absolute) {
                    writer.overflow = true;
                } else {
                    writer.attempted.insert(absolute.clone());
                    if completed { writer.claimed.insert(absolute); }
                }
            }
        }
    }

    // Use structured provider data before display clipping. A tool title, command
    // string or path mentioned in prose is not evidence of a successful write.
    fn observe(&mut self, provider: &str, value: &serde_json::Value) {
        if provider == "codex" {
            let (item, finished) = match value["method"].as_str() {
                Some("item/started") => (&value["params"]["item"], false),
                Some("item/completed") => (&value["params"]["item"], true),
                None if value["type"] == "item.started" => (&value["item"], false),
                None if value["type"] == "item.completed" => (&value["item"], true),
                _ => return,
            };
            if !matches!(item["type"].as_str(), Some("fileChange" | "file_change"))
            { return; }
            let completed = finished && item["status"] == "completed";
            if let Some(changes) = item["changes"].as_array() {
                for change in changes {
                    if let Some(path) = change["path"].as_str() { self.record(path, completed); }
                    if let Some(path) = change["kind"]["move_path"].as_str()
                        .or_else(|| change["kind"]["movePath"].as_str()) {
                        self.record(path, completed);
                    }
                }
            }
            return;
        }
        let Some(blocks) = value["message"]["content"].as_array() else { return };
        for block in blocks {
            match (value["type"].as_str(), block["type"].as_str()) {
                (Some("assistant"), Some("tool_use")) => {
                    let field = match block["name"].as_str() {
                        Some("Write" | "Edit" | "MultiEdit") => "file_path",
                        Some("NotebookEdit") => "notebook_path",
                        _ => continue,
                    };
                    if let (Some(id), Some(path)) = (block["id"].as_str(), block["input"][field].as_str()) {
                        self.record(path, false);
                        if self.pending.len() < MAX_WRITE_PATHS {
                            self.pending.insert(id.into(), path.into());
                        }
                    }
                }
                (Some("user"), Some("tool_result")) => {
                    if let Some(path) = block["tool_use_id"].as_str().and_then(|id| self.pending.remove(id)) {
                        if block["is_error"] != true { self.record(&path, true); }
                    }
                }
                _ => {}
            }
        }
    }

    fn finish(self) -> Option<HashSet<String>> {
        let mut writers = WRITERS.lock();
        let index = writers.iter().position(|w| w.id == self.id)?;
        let mut writer = writers.swap_remove(index);
        if !writer.shared { return None; }
        // A peer may already have written a file before its success event arrives.
        // Reserve attempted paths in both directions even if the tool never finishes.
        let mut ambiguous = writer.overflow;
        for peer in writers.iter_mut().filter(|peer| peer.overlaps(&writer.root)) {
            ambiguous |= peer.overflow;
            if writer.overflow || peer.excluded.len() + writer.attempted.len() > MAX_WRITE_PATHS {
                peer.overflow = true;
            } else {
                peer.excluded.extend(writer.attempted.iter().cloned());
            }
            writer.claimed.retain(|path| !peer.attempted.contains(path));
        }
        if ambiguous { return Some(HashSet::new()); }
        Some(writer.claimed.difference(&writer.excluded)
            .filter_map(|path| crate::paths::rel_in(&writer.root, path)).collect())
    }
}

impl Drop for WriteScope {
    fn drop(&mut self) {
        WRITERS.lock().retain(|w| w.id != self.id);
    }
}

fn strip_terminal_controls(input: &str) -> String {
    let mut output = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(character) = chars.next() {
        if character != '\u{1b}' {
            output.push(character);
            continue;
        }
        match chars.next() {
            Some('[') => {
                for character in chars.by_ref() {
                    if ('@'..='~').contains(&character) {
                        break;
                    }
                }
            }
            Some(']' | 'P' | '^' | '_' | 'X') => {
                let mut escape = false;
                for character in chars.by_ref() {
                    if character == '\u{7}' || (escape && character == '\\') {
                        break;
                    }
                    escape = character == '\u{1b}';
                }
            }
            Some(_) | None => {}
        }
    }
    output
}

fn clean_agent_diagnostic(input: &str) -> Option<String> {
    let cleaned = strip_terminal_controls(input).trim().to_string();
    if cleaned.is_empty() {
        return None;
    }
    let mut chars = cleaned.chars();
    let prefix: String = chars.by_ref().take(MAX_AGENT_DIAGNOSTIC_CHARS).collect();
    Some(if chars.next().is_some() {
        const SUFFIX: &str = "… [diagnostic truncated]";
        let content: String = prefix
            .chars()
            .take(MAX_AGENT_DIAGNOSTIC_CHARS - SUFFIX.chars().count())
            .collect();
        format!("{content}{SUFFIX}")
    } else {
        prefix
    })
}

fn is_duplicate_diagnostic(previous: &mut Option<String>, text: &str) -> bool {
    let duplicate = previous.as_deref() == Some(text);
    *previous = Some(text.to_string());
    duplicate
}

fn clean_agent_event(event: AgentEvent, diagnostic_seen: &AtomicBool) -> Option<AgentEvent> {
    match event {
        AgentEvent::Stderr { text } => {
            let text = clean_agent_diagnostic(&text)?;
            diagnostic_seen.store(true, Ordering::Relaxed);
            Some(AgentEvent::Stderr { text })
        }
        event => Some(event),
    }
}

fn should_report_early_eof(
    finished: Option<bool>,
    cancelled: bool,
    specific_failure_reported: bool,
    diagnostic_seen: bool,
) -> bool {
    finished.is_none() && !cancelled && !specific_failure_reported && !diagnostic_seen
}

pub struct AgentTurn {
    /// Owning window: a destroyed window must not leave an agent writing into the project
    pub owner: String,
    run_id: String,
    pid: Option<u32>,
    pub cancelled: Arc<AtomicBool>,
    menu_bar_task: Option<MenuBarTaskKey>,
    transport: Arc<parking_lot::Mutex<agent::transport::Transport>>,
    events: SyncSender<AgentEvent>,
}

impl AgentTurn {
    pub fn kill(&self) {
        if let Some(mut transport) = self.transport.try_lock() { transport.interrupt(); }
        if let Some(pid) = self.pid { kill_process_group(pid); }
    }
}

fn kill_process_group(pid: u32) {
    #[cfg(unix)]
    unsafe {
        // setsid makes the CLI the group leader; wrappers' children must be reaped too.
        let pgid = -(pid as i32);
        libc::kill(pgid, libc::SIGHUP);
        libc::kill(pgid, libc::SIGTERM);
        libc::kill(pgid, libc::SIGKILL);
    }
    #[cfg(windows)]
    {
        let _ = crate::proc::command("taskkill")
            .args(["/T", "/F", "/PID", &pid.to_string()])
            .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
    }
}

fn finish_turn(app: &AppHandle, chat_id: &str, run_id: &str, outcome: MenuBarTaskOutcome, duration_ms: Option<u64>) {
    let state = app.state::<AppState>();
    let finished = {
        let mut turns = state.agent_turns.lock();
        if turns.get(chat_id).is_some_and(|turn| turn.run_id == run_id) {
            turns.remove(chat_id)
        } else {
            None
        }
    };
    if let Some(key) = finished.and_then(|turn| turn.menu_bar_task.clone()) {
        crate::menu_bar::task_finished(app, &key, outcome, duration_ms);
    }
}

pub fn kill_turns(app: &AppHandle, turns: &mut HashMap<String, Arc<AgentTurn>>, owner: Option<&str>) {
    let ids: Vec<String> = turns
        .iter()
        .filter(|(_, turn)| owner.map_or(true, |owner| turn.owner.as_str() == owner))
        .map(|(id, _)| id.clone())
        .collect();
    let killed: Vec<Arc<AgentTurn>> = ids.iter().filter_map(|id| turns.remove(id)).collect();
    for turn in killed {
        turn.cancelled.store(true, Ordering::Relaxed);
        turn.kill();
        if let Some(key) = turn.menu_bar_task.as_ref() {
            crate::menu_bar::task_finished(app, key, MenuBarTaskOutcome::Stopped, None);
        }
    }
    if let Some(owner) = owner { crate::menu_bar::owner_removed(app, owner); }
}

#[tauri::command(async)]
pub fn agent_providers(force: bool) -> Vec<providers::AgentProviderInfo> {
    providers::scan(force)
}

#[tauri::command(async)]
pub fn agent_models(provider: String, force: bool) -> providers::AgentCatalog {
    providers::catalog(&provider, force)
}

/// Read-only skill discovery for the composer's `$` picker. The root is authorized like every
/// other project path; the scan itself only reads the known skill directories.
#[tauri::command(async)]
pub fn agent_skills(
    state: State<'_, AppState>,
    root: String,
) -> AppResult<Vec<agent::skills::SkillInfo>> {
    let root = state.authorize(&root)?;
    Ok(agent::skills::scan(&root))
}

#[tauri::command(async)]
pub fn agent_write_blocked(
    window: tauri::Window,
    state: State<'_, AppState>,
    root: String,
) -> AppResult<bool> {
    let root = state.authorize_window(window.label(), &root)?;
    let full = state.agent_turns.lock().len() >= MAX_TURNS;
    Ok(full || WRITERS.lock().iter().any(|peer| peer.overlaps(&root)))
}

#[tauri::command(async)]
pub fn agent_send(
    app: AppHandle,
    window: tauri::Window,
    state: State<'_, AppState>,
    mut request: AgentTurnRequest,
    confirmed_writers: Option<String>,
) -> AppResult<Option<WriteConflict>> {
    // The window comes from the saved endpoint, never from the request: same rule as the URL and key.
    let settings = crate::commands::theme::read_settings(&app);
    if !settings.agent_enabled {
        return Err(AppError::c("agent.disabled"));
    }
    let custom_prompt = settings.agent_custom_prompt.as_str();
    if !store::valid_id(&request.chat_id) || !store::valid_id(&request.run_id) {
        return Err(AppError::c("agent.invalidId"));
    }
    if request.prompt.trim().is_empty() {
        return Err(AppError::c("agent.emptyPrompt"));
    }
    // The workspace allow-list is the permission boundary: never spawn outside a granted root.
    let root = state.authorize_window(window.label(), &request.root)?;
    agent::validate_context(&root, &request.attachments)?;

    let info = providers::scan(false)
        .into_iter()
        .find(|provider| provider.id == request.provider)
        .ok_or_else(|| AppError::c("agent.notInstalled"))?;
    if !info.supported {
        return Err(AppError::c("agent.unsupported"));
    }
    let Some(command) = info.command.clone() else {
        return Err(AppError::c("agent.notInstalled"));
    };

    if matches!(
        request.session_action,
        agent::AgentSessionAction::Resume | agent::AgentSessionAction::Fork
    ) && request
        .session_id
        .as_deref()
        .is_none_or(|id| id.trim().is_empty())
    {
        return Err(AppError::c("agent.invalidId"));
    }
    if matches!(request.session_action, agent::AgentSessionAction::Fork)
        && !providers::supports_fork(Path::new(&command), &request.provider)
    {
        return Err(AppError::p("agent.protocolUpgrade", [("provider", request.provider.clone()), ("detail", "Native fork is unavailable.".into())]));
    }
    // The saved endpoint is resolved once and reused for both the launch arguments and the injection.
    // Two lookups would re-read settings, and a change landing between them would let the window the
    // CLI is told disagree with the one its environment was built from.
    let custom_provider = resolve_custom_provider(&app, &request);
    // Both CLIs guess a window for a model outside their catalog, and the launch arguments need the
    // real one (Claude Code only reaches its 1M budget through the model tag). Same source as the
    // injection below, so the ring and the CLI cannot disagree.
    if let Some(provider) = custom_provider.as_ref() {
        request.context_window = request
            .model
            .as_deref()
            .and_then(|id| provider.models.iter().find(|entry| entry.id == id))
            .and_then(|entry| entry.context_window);
    }
    let launch = match request.provider.as_str() {
        "claude" => agent::claude::launch(Path::new(&command), &request, &root, custom_prompt),
        "codex" => agent::codex::launch(Path::new(&command), &request, &root),
        _ => return Err(AppError::c("agent.unsupported")),
    };

    let mut turns = state.agent_turns.lock();
    if turns.contains_key(&request.chat_id) {
        return Err(AppError::c("agent.busy"));
    }
    if turns.len() >= MAX_TURNS {
        return Err(AppError::c("agent.tooManyTurns"));
    }

    let turn_prompt = agent::compose_turn_prompt(
        request.context.as_deref(),
        request.quote.as_ref(),
        &request.prompt,
    )
    .map_err(|_| AppError::c("agent.requestTooLarge"))?;
    let prompt = agent::build_prompt(&turn_prompt, &request.mentions, &request.attachments);
    // Codex has no system-prompt flag: the workspace boundary and custom prompt travel with it.
    let prompt = if request.provider == "codex" {
        agent::prompt_with_instructions(&prompt, &root, custom_prompt)
    } else {
        prompt
    };

    // Baseline for the turn's change card and undo: the worktree tree before the CLI can write.
    // Read-only turns cannot modify files, so they skip the extra `git add -A` entirely.
    let snapshot_root = root.clone();
    let writable = request.permission() != agent::AgentPermissionMode::ReadOnly;
    let mut scope = if writable {
        match WriteScope::begin(&snapshot_root, false, confirmed_writers.as_deref()) {
            Ok(scope) => Some(scope),
            Err(conflict) => return Ok(Some(conflict)),
        }
    } else {
        None
    };
    let start_baseline = scope.as_ref().and_then(|_| crate::commands::git::turn_snapshot(&snapshot_root));

    let mut cmd = providers::build_command(&launch.program, &launch.args);
    cmd.current_dir(&root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        // Started from inside Claude Code (e.g. Tide opened from a terminal in it), the CLI
        // would otherwise think it is nested.
        .env_remove("CLAUDECODE");
    providers::configure_agent_environment(&mut cmd);
    // A saved endpoint contributes env/args for this spawn only. Everything is re-read from the
    // stored settings and the secret store, so a request can never inject its own URL or key.
    if let Some(provider) = custom_provider.as_ref() {
        let secret = secrets::get(&provider.id);
        // A model outside Codex's catalog needs its window supplied in a catalog file; a `-c` override
        // does not reach it. Claude Code needs nothing here — its window travels as a model tag.
        let catalog = if provider.cli == "codex" {
            codex_catalog_path(&app, provider, request.model.as_deref(), Path::new(&command))
        } else {
            None
        };
        let injection = crate::agent_providers::injection(
            &provider,
            secret.as_deref(),
            request.model.as_deref(),
            catalog.as_deref(),
        );
        for (name, value) in injection.env {
            cmd.env(name, value);
        }
        for arg in injection.args {
            cmd.arg(arg);
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        unsafe {
            cmd.pre_exec(|| {
                libc::setsid();
                Ok(())
            });
        }
    }

    let started = Instant::now();
    let mut child = cmd
        .spawn()
        .map_err(|e| AppError::p("agent.spawnFailed", [("error", e.to_string())]))?;
    let pid = Some(child.id());
    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| AppError::p("agent.spawnFailed", [("error", "stdio".into())]))?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| AppError::p("agent.spawnFailed", [("error", "stdio".into())]))?;
    let stderr = child.stderr.take();

    let transport = Arc::new(parking_lot::Mutex::new(agent::transport::Transport::new(stdin, request.clone(), prompt)));
    if let Err(error) = transport.lock().start() {
        kill_process_group(child.id());
        let _ = child.wait();
        return Err(error);
    }
    let (tx, rx) = sync_channel::<AgentEvent>(256);
    let cancelled = Arc::new(AtomicBool::new(false));
    let menu_bar_task = request.menu_bar_task.as_ref().map(|display| {
        MenuBarTaskInput::from_request(
            window.label(),
            &request.chat_id,
            &request.run_id,
            &request.root,
            &request.provider,
            Some(display.title.as_str()),
            Some(display),
        )
    });
    let menu_bar_key = menu_bar_task.as_ref().map(|task| task.key.clone());
    turns.insert(
        request.chat_id.clone(),
        Arc::new(AgentTurn {
            owner: window.label().to_string(),
            run_id: request.run_id.clone(),
            pid,
            cancelled: cancelled.clone(),
            menu_bar_task: menu_bar_key,
            transport: transport.clone(),
            events: tx.clone(),
        }),
    );
    drop(turns);
    if let Some(task) = menu_bar_task {
        crate::menu_bar::task_started(&app, task);
    }

    let chat_id = request.chat_id.clone();
    let provider_id = request.provider.clone();
    let claude_model = request.model.clone();

    let events = TurnEvents {
        app: app.clone(),
        chat_id: chat_id.clone(),
        run_id: request.run_id.clone(),
        sequence: Arc::new(parking_lot::Mutex::new(0)),
    };
    let diagnostic_seen = Arc::new(AtomicBool::new(false));
    let stderr_reader = if let Some(stderr) = stderr {
        let stderr_tx = tx.clone();
        let stderr_diagnostic_seen = diagnostic_seen.clone();
        Some(std::thread::spawn(move || {
            let mut reader = BufReader::new(stderr);
            let mut raw = Vec::new();
            let mut emitted = 0usize;
            let mut previous = None;
            // Keep draining even after the cap, otherwise a chatty CLI blocks on a full pipe.
            loop {
                raw.clear();
                match reader.read_until(b'\n', &mut raw) {
                    Ok(0) => break,
                    Ok(_) => {}
                    Err(_) => break,
                }
                let line = String::from_utf8_lossy(&raw);
                let Some(text) = clean_agent_diagnostic(&line) else {
                    continue;
                };
                if is_duplicate_diagnostic(&mut previous, &text) || emitted >= 200 {
                    continue;
                }
                emitted += 1;
                stderr_diagnostic_seen.store(true, Ordering::Relaxed);
                if stderr_tx.send(AgentEvent::Stderr { text }).is_err() { break; }
            }
        }))
    } else {
        None
    };

    // Bound handshake hangs without imposing a deadline on long model/tool executions.
    let (watchdog_stop_tx, watchdog_stop_rx) = sync_channel::<()>(1);
    let watchdog_transport = Arc::downgrade(&transport);
    let watchdog_turn = state.agent_turns.lock().get(&request.chat_id).map(Arc::downgrade);
    std::thread::spawn(move || {
        if watchdog_stop_rx.recv_timeout(Duration::from_secs(60)).is_ok() { return; }
        if let (Some(transport), Some(turn)) = (watchdog_transport.upgrade(), watchdog_turn.and_then(|turn| turn.upgrade())) {
            let timed_out = { let control = transport.lock(); !control.ready && control.finished.is_none() };
            if timed_out { turn.kill(); }
        }
    });
    let turn = state.agent_turns.lock().get(&request.chat_id).cloned();
    let cancel_flag = cancelled.clone();
    let timeline_app = app.clone();
    let stdout_diagnostic_seen = diagnostic_seen.clone();
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        let mut line = Vec::new();
        let mut specific_failure_reported = false;
        let mut claude_state = agent::claude::State::with_model(claude_model);
        let mut codex_state = agent::codex::State::default();
        let parsed = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        'read: loop {
            line.clear();
            match reader.read_until(b'\n', &mut line) {
                Ok(0) => break,
                Ok(_) => {
                    let line = String::from_utf8_lossy(&line);
                    let text = line.trim_end_matches(|character| character == '\r' || character == '\n');
                    if text.is_empty() {
                        continue;
                    }
                    let value = serde_json::from_str::<serde_json::Value>(text).ok();
                    if let Some(value) = value.as_ref() {
                        if let Some(scope) = scope.as_mut() {
                            scope.observe(&provider_id, value);
                        }
                        let control = transport.lock().receive(value);
                        match control {
                            Ok(events) => {
                                if !events.is_empty() {
                                    let buffered = if provider_id == "claude" { agent::claude::flush(&mut claude_state) } else { agent::codex::flush(&mut codex_state) };
                                    for event in buffered {
                                        if let Some(event) = clean_agent_event(event, &stdout_diagnostic_seen) {
                                            if tx.send(event).is_err() { break 'read; }
                                        }
                                    }
                                }
                                for event in events {
                                    if let Some(event) = clean_agent_event(event, &stdout_diagnostic_seen) {
                                        if tx.send(event).is_err() { break 'read; }
                                    }
                                }
                            },
                            Err(error) => {
                                let _ = tx.send(AgentEvent::Failure { error: serde_json::to_value(error).unwrap_or_default() });
                                specific_failure_reported = true;
                                transport.lock().finished = Some(false);
                                break 'read;
                            }
                        }
                    }
                    let events = if provider_id == "claude" {
                        agent::claude::translate(text, &mut claude_state)
                    } else {
                        agent::codex::translate(text, &mut codex_state)
                    };
                    for event in events {
                        if let Some(event) = clean_agent_event(event, &stdout_diagnostic_seen) {
                            if tx.send(event).is_err() { break 'read; }
                        }
                    }
                    if transport.lock().finished.is_some() { break 'read; }
                }
                Err(_) => break,
            }
        }
        }));
        if parsed.is_err() {
            transport.lock().finished = Some(false);
            let error = AppError::p("agent.protocolUpgrade", [
                ("provider", provider_id.clone()),
                ("detail", "The local agent stream could not be decoded. Restart Tide and retry.".into()),
            ]);
            let _ = tx.send(AgentEvent::Failure { error: serde_json::to_value(error).unwrap_or_default() });
            specific_failure_reported = true;
        }
        let events = if provider_id == "claude" {
            agent::claude::flush(&mut claude_state)
        } else {
            agent::codex::flush(&mut codex_state)
        };
        for event in events {
            if let Some(event) = clean_agent_event(event, &stdout_diagnostic_seen) {
                if tx.send(event).is_err() {
                    break;
                }
            }
        }
        let native_result = transport.lock().finished;
        let duration_ms = started.elapsed().as_millis().min(u64::MAX as u128) as u64;
        let completed_at = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis().min(u64::MAX as u128) as u64;
        let _ = watchdog_stop_tx.send(());
        // EOF lets the provider flush native session state; a bounded grace period still reaps wrappers.
        transport.lock().close();
        let shutdown = Instant::now();
        while shutdown.elapsed() < Duration::from_millis(500) {
            if !matches!(child.try_wait(), Ok(None)) { break; }
            std::thread::sleep(Duration::from_millis(10));
        }
        if let Some(turn) = turn { turn.kill(); }
        let status = child.wait();
        if let Some(stderr_reader) = stderr_reader {
            let _ = stderr_reader.join();
        }
        let cancelled = cancel_flag.load(Ordering::Relaxed);
        if should_report_early_eof(
            native_result,
            cancelled,
            specific_failure_reported,
            diagnostic_seen.load(Ordering::Relaxed),
        ) {
            let error = AppError::p("agent.protocolUpgrade", [
                ("provider", provider_id.clone()),
                ("detail", "Stream ended before a final turn result; update the local CLI and retry.".into()),
            ]);
            let _ = tx.send(AgentEvent::Failure { error: serde_json::to_value(error).unwrap_or_default() });
        }
        // Snapshot the end state before `Done` is emitted: a queued next turn starts on `Done`
        // and must not leak its writes into this turn's diff. The diff itself is two read-only
        // `git diff` runs against two trees, so `Done` only waits for the snapshot.
        let end = start_baseline.as_ref().and_then(|_| crate::commands::git::turn_snapshot(&snapshot_root));
        let owned = scope.and_then(WriteScope::finish);
        let mut warning = writable.then_some("unavailable");
        if let (Some(start), Some(end)) = (start_baseline.as_ref(), end.as_ref()) {
            if let Some(changes) = crate::commands::git::turn_changes(&snapshot_root, start, end, owned.as_ref()) {
                warning = if owned.is_some() && start.snapshot.worktree != end.snapshot.worktree {
                    Some("overlap")
                } else if start.snapshot.index.is_none() || end.snapshot.index.is_none() {
                    Some("unavailable")
                } else { None };
                let _ = tx.send(AgentEvent::TurnChanges { changes: changes.clone() });
                if !changes.files.is_empty() {
                    let history_root = snapshot_root.clone();
                    std::thread::spawn(move || super::timeline::agent_versions(&timeline_app,&history_root,&changes));
                }
            }
        }
        if let Some(reason) = warning {
            let _ = tx.send(AgentEvent::ChangeWarning { reason });
        }
        let _ = tx.send(AgentEvent::Done {
            ok: native_result == Some(true) && !cancelled,
            cancelled,
            code: if native_result.is_some() { None } else { status.ok().and_then(|status| status.code()) },
            duration_ms,
            completed_at,
        });
    });

    let app_for_events = app.clone();
    std::thread::spawn(move || {
        // Coalesce token deltas: one IPC per 24ms instead of one per token.
        let mut pending: Option<(String, String)> = None;
        let mut saw_done = false;
        let emit_pending = |pending: &mut Option<(String, String)>| {
            if let Some((item_id, text)) = pending.take() {
                if !text.is_empty() {
                    events.emit(AgentEvent::TextDelta { item_id, text });
                }
            }
        };
        loop {
            match rx.recv_timeout(Duration::from_millis(24)) {
                Ok(AgentEvent::TextDelta { item_id, text }) => {
                    if matches!(&pending, Some((id, _)) if id == &item_id) {
                        let mut flush_now = false;
                        if let Some((_, buffer)) = pending.as_mut() {
                            buffer.push_str(&text);
                            // A model that never pauses must not grow the pending string forever
                            flush_now = buffer.len() >= 8 * 1024;
                        }
                        if flush_now {
                            emit_pending(&mut pending);
                        }
                    } else {
                        emit_pending(&mut pending);
                        pending = Some((item_id, text));
                    }
                }
                Ok(event) => {
                    emit_pending(&mut pending);
                    // Free the chat before the frontend sees Done: a retry (or the next message)
                    // must not race the cleanup and be rejected as "busy".
                    if let AgentEvent::Done { ok, cancelled, duration_ms, .. } = &event {
                        saw_done = true;
                        let outcome = if *cancelled {
                            MenuBarTaskOutcome::Stopped
                        } else if *ok {
                            MenuBarTaskOutcome::Success
                        } else {
                            MenuBarTaskOutcome::Failed
                        };
                        finish_turn(&app_for_events, &chat_id, &events.run_id, outcome, Some(*duration_ms));
                    }
                    events.emit(event);
                    if saw_done { break; }
                }
                Err(RecvTimeoutError::Timeout) => emit_pending(&mut pending),
                Err(RecvTimeoutError::Disconnected) => break,
            }
        }
        emit_pending(&mut pending);
        // A parser panic drops the sender without a Done: never leave the chat spinning forever
        if !saw_done {
            let duration_ms = started.elapsed().as_millis().min(u64::MAX as u128) as u64;
            finish_turn(&app_for_events, &chat_id, &events.run_id, MenuBarTaskOutcome::Failed, Some(duration_ms));
            if writable { events.emit(AgentEvent::ChangeWarning { reason: "unavailable" }); }
            events.emit(AgentEvent::Done {
                ok: false,
                cancelled: false,
                code: None,
                duration_ms,
                completed_at: SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis().min(u64::MAX as u128) as u64,
            });
        }
        // Done already released this turn before notifying the view. Never remove a newer turn.
    });

    Ok(None)
}

#[tauri::command]
pub fn agent_menu_bar_queue(
    window: tauri::Window,
    state: State<'_, AppState>,
    request: MenuBarQueuedTaskRequest,
) -> AppResult<()> {
    if !store::valid_id(&request.chat_id) || !store::valid_id(&request.menu_bar_task.id) {
        return Err(AppError::c("agent.invalidId"));
    }
    let _ = state.authorize(&request.root)?;
    let Some(input) = MenuBarTaskInput::from_queued(
        window.label(),
        &request.chat_id,
        &request.root,
        &request.provider,
        &request.menu_bar_task,
    ) else {
        return Err(AppError::c("agent.invalidId"));
    };
    crate::menu_bar::task_queued(window.app_handle(), input);
    Ok(())
}

#[tauri::command]
pub fn agent_menu_bar_unqueue(
    window: tauri::Window,
    chat_id: String,
    task_id: String,
) -> AppResult<()> {
    if !store::valid_id(&chat_id) || !store::valid_id(&task_id) {
        return Err(AppError::c("agent.invalidId"));
    }
    crate::menu_bar::task_unqueued(window.app_handle(), window.label(), &chat_id, &task_id);
    Ok(())
}

#[tauri::command]
pub fn agent_menu_bar_remove(
    window: tauri::Window,
    chat_id: String,
    revision: u64,
) -> AppResult<()> {
    if !store::valid_id(&chat_id) {
        return Err(AppError::c("agent.invalidId"));
    }
    crate::menu_bar::task_removed(window.app_handle(), window.label(), &chat_id, revision);
    Ok(())
}

#[tauri::command]
pub fn agent_cancel(window: tauri::Window, state: State<'_, AppState>, chat_id: String) -> AppResult<()> {
    let turn = state.agent_turns.lock().get(&chat_id).cloned();
    if let Some(turn) = turn {
        if turn.owner != window.label() { return Err(AppError::c("agent.permissionExpired")); }
        turn.cancelled.store(true, Ordering::Relaxed);
        turn.kill();
    }
    Ok(())
}

fn validate_permission_owner(owner: &str, active_run: &str, cancelled: bool, window: &str, run_id: &str) -> AppResult<()> {
    if owner != window || active_run != run_id || cancelled { Err(AppError::c("agent.permissionExpired")) } else { Ok(()) }
}

#[tauri::command(async)]
pub fn agent_permission_respond(
    window: tauri::Window, state: State<'_, AppState>, chat_id: String,
    run_id: String, request_id: String, allow: bool,
) -> AppResult<()> {
    let turn = state.agent_turns.lock().get(&chat_id).cloned()
        .ok_or_else(|| AppError::c("agent.permissionExpired"))?;
    validate_permission_owner(&turn.owner, &turn.run_id, turn.cancelled.load(Ordering::Relaxed), window.label(), &run_id)?;
    // Keep the reader behind this decision until the ordered event is queued.
    let mut control = turn.transport.lock();
    let event = control.respond(&request_id, allow)?;
    turn.events.send(event).map_err(|_| AppError::c("agent.permissionExpired"))
}

#[tauri::command(async)]
pub fn agent_chat_open(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    recent_limit: usize,
    root: Option<String>,
) -> AppResult<Option<store::AgentChatPage>> {
    if let Some(root) = root {
        let root = state.authorize(&root)?;
        return store::open_project_chat(&app, &id, recent_limit, &root.to_string_lossy());
    }
    store::open_chat(&app, &id, recent_limit)
}

#[tauri::command(async)]
pub fn agent_chat_page(
    app: AppHandle,
    id: String,
    before_id: Option<String>,
    after_id: Option<String>,
    limit: usize,
) -> AppResult<Option<store::AgentChatPage>> {
    store::page_chat(&app, &id, before_id.as_deref(), after_id.as_deref(), limit)
}

#[tauri::command(async)]
pub fn agent_chat_apply(
    app: AppHandle,
    id: String,
    patch: store::AgentChatPatch,
) -> AppResult<Option<store::AgentChatPage>> {
    store::apply_chat(&app, &id, patch)
}

#[tauri::command(async)]
pub fn agent_chat_reset(
    app: AppHandle,
    id: String,
    header: store::AgentChatRecord,
) -> AppResult<store::AgentChatPage> {
    store::reset_chat(&app, &id, header)
}

#[tauri::command(async)]
pub fn agent_chat_list(
    app: AppHandle,
    state: State<'_, AppState>,
    root: String,
    request: store::HistoryListRequest,
) -> AppResult<store::AgentChatListResult> {
    let root = state.authorize(&root)?;
    store::list_chats(&app, &root.to_string_lossy(), request)
}

#[tauri::command(async)]
pub fn agent_chat_clone(
    app: AppHandle,
    state: State<'_, AppState>,
    from_id: String,
    header: store::AgentChatRecord,
) -> AppResult<store::AgentChatPage> {
    if let Some(root) = header.get("root").and_then(serde_json::Value::as_str) {
        state.authorize(root)?;
    }
    store::clone_chat(&app, &from_id, header)
}

#[tauri::command(async)]
pub fn agent_chat_update_meta(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    root: String,
    patch: store::AgentChatMetaPatch,
) -> AppResult<()> {
    let root = state.authorize(&root)?;
    // A loaded transcript in another window owns the header; reject while its turn is registered.
    let turns = state.agent_turns.lock();
    if turns.contains_key(&id) {
        return Err(AppError::c("agent.busy"));
    }
    store::update_chat_meta(&app, &id, &root.to_string_lossy(), patch)
}

#[tauri::command(async)]
pub fn agent_chat_delete(app: AppHandle, state: State<'_, AppState>, id: String, root: String) -> AppResult<()> {
    let root = state.authorize(&root)?;
    // Hold the turn registry through deletion so a turn cannot register between the check and removal.
    let turns = state.agent_turns.lock();
    if turns.contains_key(&id) {
        return Err(AppError::c("agent.busy"));
    }
    store::delete_chat(&app, &id, &root.to_string_lossy())
}

#[tauri::command(async)]
pub fn agent_chat_delete_all(
    app: AppHandle,
    state: State<'_, AppState>,
    root: String,
    protected_ids: Vec<String>,
) -> AppResult<Vec<String>> {
    let root = state.authorize(&root)?;
    // Keep the turn registry locked through removal so a new turn cannot start for a chat that the
    // batch is about to delete. Both UI-protected chats and registered turns are left untouched.
    let turns = state.agent_turns.lock();
    let mut protected: HashSet<String> = protected_ids.into_iter().collect();
    protected.extend(turns.keys().cloned());
    store::delete_all_chats(&app, &root.to_string_lossy(), &protected)
}

/// Generate (and cache) the Codex catalog file carrying this model's real window.
///
/// Returns `None` when the model sets no window, when the CLI's own catalog cannot be read, or when the
/// file cannot be written. Every one of those must degrade to "let Codex use its own value": a turn that
/// refuses to start because a convenience override failed is worse than a wrong window.
///
/// The file lives in Tide's cache, never in `~/.codex`: the user's config belongs to them, and a
/// generated file there would outlive Tide and surprise the CLI's own runs.
fn codex_catalog_path(
    app: &AppHandle,
    provider: &crate::commands::theme::CustomProvider,
    model: Option<&str>,
    program: &Path,
) -> Option<PathBuf> {
    let model = model.filter(|id| !id.is_empty())?;
    // `is_usable_window` takes and returns an Option, so it filters rather than maps: a window below
    // the floor is a typo, and generating a catalog from it would mislead Codex's compaction.
    let window = agent::catalog::is_usable_window(
        provider
            .models
            .iter()
            .find(|entry| entry.id == model)
            .and_then(|entry| entry.context_window),
    )?;
    let builtin = agent::catalog::builtin_catalog(program)?;
    let catalog = agent::catalog::with_model(&builtin, model, window)?;
    let bytes = serde_json::to_vec(&catalog).ok()?;
    let dir = app.path().app_cache_dir().ok()?.join("codex-catalog");
    std::fs::create_dir_all(&dir).ok()?;
    // One file per endpoint + model: two chats on different models must not overwrite each other's
    // catalog mid-turn, so they are keyed rather than shared.
    let name = format!("{}-{}.json", sanitize(&provider.id), sanitize(model));
    let path = dir.join(name);
    crate::paths::write_atomic(&path, &bytes).ok()?;
    // Each write sweeps siblings past the retention window, the same rule attachments use: no timer,
    // and a renamed model or endpoint cannot leave a file behind forever.
    prune_stale_catalogs(&dir);
    Some(path)
}

/// Delete generated catalogs older than the retention window.
///
/// Only `*.json` in Tide's own cache directory is considered, so a file the user placed elsewhere is
/// untouched. A failure is ignored: a stale entry costs a few bytes, while an error here must not
/// block the turn that needs the fresh file.
fn prune_stale_catalogs(dir: &Path) {
    const RETENTION: std::time::Duration = std::time::Duration::from_secs(7 * 24 * 60 * 60);
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let cutoff = SystemTime::now().checked_sub(RETENTION);
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
            continue;
        }
        // A symlink is skipped so a planted link cannot redirect the look at some other file.
        let Ok(meta) = std::fs::symlink_metadata(&path) else { continue };
        if meta.file_type().is_symlink() || !meta.is_file() {
            continue;
        }
        let stale = meta
            .modified()
            .ok()
            .zip(cutoff)
            .is_some_and(|(modified, cutoff)| modified < cutoff);
        if stale {
            let _ = std::fs::remove_file(&path);
        }
    }
}

/// Keep a generated file name inside the cache dir: anything but `[A-Za-z0-9._-]` becomes `_`.
fn sanitize(value: &str) -> String {
    value
        .chars()
        .map(|ch| if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-') { ch } else { '_' })
        .collect()
}

/// The saved provider this turn should spawn under, if any.
///
/// The request only carries an id; the URL, CLI and models come from persisted settings so a
/// compromised or buggy caller cannot redirect a turn to an arbitrary endpoint. A provider that was
/// disabled or deleted after the turn was queued simply resolves to `None`.
fn resolve_custom_provider(
    app: &AppHandle,
    request: &AgentTurnRequest,
) -> Option<crate::commands::theme::CustomProvider> {
    let id = request.custom_provider_id.as_deref()?.trim();
    if id.is_empty() {
        return None;
    }
    let settings = crate::commands::theme::read_settings(app);
    settings
        .custom_providers
        .into_iter()
        .find(|provider| provider.id == id && provider.enabled && provider.cli == request.provider)
}

#[tauri::command(async)]
pub fn agent_tabs_save(
    app: AppHandle,
    window: tauri::Window,
    state: State<'_, AppState>,
    root: String,
    tabs: Vec<store::AgentTabRef>,
    active: Option<String>,
) -> AppResult<()> {
    let dir = crate::commands::theme::project_session_dir(&app, &state, window.label(), &root)?;
    store::save_tabs(&dir, &root, store::AgentTabs { tabs, active })
}

#[tauri::command(async)]
pub fn agent_tabs_load(
    app: AppHandle,
    window: tauri::Window,
    state: State<'_, AppState>,
    root: String,
) -> AppResult<store::AgentTabs> {
    let dir = crate::commands::theme::project_session_dir(&app, &state, window.label(), &root)?;
    store::load_tabs(&app, &dir, &root)
}

/// Store a provider key in the OS secret store. The key never enters settings.json.
#[tauri::command(async)]
pub fn agent_secret_set(provider_id: String, key: String) -> AppResult<()> {
    secrets::set(&provider_id, &key)
}

#[tauri::command(async)]
pub fn agent_secret_delete(provider_id: String) -> AppResult<()> {
    secrets::delete(&provider_id)
}

/// Whether a key is stored, so the UI can show "configured" without reading the secret back.
#[tauri::command(async)]
pub fn agent_secret_has(provider_id: String) -> bool {
    secrets::has(&provider_id)
}

/// Send one minimal request so the settings page can tell a bad URL from a bad key or model.
/// Reads the provider and its key from persisted state, never from the caller.
#[tauri::command]
pub async fn agent_provider_test(
    app: AppHandle,
    provider_id: String,
    model: Option<String>,
) -> AppResult<crate::commands::agent_probe::ProbeResult> {
    let settings = crate::commands::theme::read_settings(&app);
    let provider = settings
        .custom_providers
        .into_iter()
        .find(|provider| provider.id == provider_id)
        .ok_or_else(|| AppError::c("agent.invalidId"))?;
    let key = secrets::get(&provider.id);
    crate::commands::agent_probe::probe(&provider, key, model.as_deref()).await
}

/// Look up one model's context window from Codex's catalog or the saved endpoint's metadata.
/// Reads the provider and key from persisted state, never from the caller.
#[tauri::command]
pub async fn agent_model_window(
    app: AppHandle,
    provider_id: String,
    model: String,
) -> AppResult<crate::commands::agent_probe::ModelWindowResult> {
    let settings = crate::commands::theme::read_settings(&app);
    let provider = settings
        .custom_providers
        .into_iter()
        .find(|provider| provider.id == provider_id)
        .ok_or_else(|| AppError::c("agent.invalidId"))?;
    let key = secrets::get(&provider.id);
    crate::commands::agent_probe::lookup_window(&provider, key, &model).await
}

#[cfg(test)]
mod write_scope_tests {
    use super::{exclusive_worktree, HashSet, Path, WriteScope};
    use serde_json::json;

    fn begin(root: &Path) -> WriteScope {
        WriteScope::begin(root, false, None).expect("uncontested write")
    }

    fn parallel(root: &Path) -> WriteScope {
        let conflict = WriteScope::begin(root, false, None).err().expect("requires confirmation");
        WriteScope::begin(root, false, conflict.token.as_deref()).expect("same peers")
    }

    #[test]
    fn conflicting_attempts_reserve_nothing_and_consent_expires_with_the_writers() {
        let root = Path::new("scope-gate");
        let child = root.join("sub");
        let first = begin(&child);
        let challenge = WriteScope::begin(root, false, None).err().expect("blocked");
        assert!(exclusive_worktree(root).is_none());
        assert_eq!(first.finish(), None);
        let replacement = begin(root);
        assert!(WriteScope::begin(&child, false, challenge.token.as_deref()).is_err());
        assert_eq!(replacement.finish(), None);
        let guard = exclusive_worktree(&child).expect("restore");
        let conflict = WriteScope::begin(root, false, challenge.token.as_deref()).err().expect("exclusive");
        assert!(conflict.token.is_none());
        drop(guard);
        assert_eq!(begin(root).finish(), None);
    }

    #[test]
    fn overlapping_question_never_inherits_edits_after_writer_finishes() {
        let root = Path::new("scope-question");
        let mut a = begin(root);
        let mut b = parallel(root);
        let independent = begin(Path::new("scope-question-other"));
        a.observe("codex", &json!({"method":"item/completed","params":{"item":{
            "type":"fileChange","status":"completed","changes":[{"path":"a.txt"}]
        }}}));
        b.observe("codex", &json!({"method":"item/completed","params":{"item":{
            "type":"fileChange","status":"failed","changes":[{"path":"failed.txt"}]
        }}}));
        assert_eq!(a.finish(), Some(HashSet::from(["a.txt".into()])));
        assert_eq!(b.finish(), Some(HashSet::new()));
        assert_eq!(independent.finish(), None);
        assert_eq!(begin(root).finish(), None);
    }

    #[test]
    fn nested_writers_exclude_disputed_paths_and_unsuccessful_tools() {
        let mut a = begin(Path::new("scope-edits"));
        let mut b = parallel(Path::new("scope-edits/sub"));
        a.observe("codex", &json!({"method":"item/completed","params":{"item":{
            "type":"fileChange","status":"completed","changes":[
                {"path":"sub/both"}, {"path":"old","kind":{"move_path":"new"}}
            ]
        }}}));
        for (id, tool, failed) in [("both","Edit",false), ("b","Write",false),
                                    ("read","Read",false), ("fail","Edit",true)] {
            b.observe("claude", &json!({"type":"assistant","message":{"content":[
                {"type":"tool_use","id":id,"name":tool,"input":{"file_path":id}}
            ]}}));
            b.observe("claude", &json!({"type":"user","message":{"content":[
                {"type":"tool_result","tool_use_id":id,"is_error":failed}
            ]}}));
        }
        a.observe("codex", &json!({"method":"item/started","params":{"item":{
            "type":"fileChange","changes":[{"path":"sub/pending"}]
        }}}));
        b.record("pending", true);
        assert_eq!(b.finish(), Some(HashSet::from(["b".into()])));
        assert_eq!(a.finish(), Some(HashSet::from(["old".into(), "new".into()])));
    }
}

#[cfg(test)]
mod permission_tests {
    use super::validate_permission_owner;
    #[test]
    fn responses_require_the_owning_window_and_current_uncancelled_run() {
        assert!(validate_permission_owner("window-a", "run-1", false, "window-a", "run-1").is_ok());
        assert!(validate_permission_owner("window-a", "run-1", false, "window-b", "run-1").is_err());
        assert!(validate_permission_owner("window-a", "run-1", false, "window-a", "run-old").is_err());
        assert!(validate_permission_owner("window-a", "run-1", true, "window-a", "run-1").is_err());
    }
}

#[cfg(test)]
mod diagnostic_tests {
    use super::{clean_agent_diagnostic, is_duplicate_diagnostic, should_report_early_eof};

    #[test]
    fn agent_diagnostics_drop_terminal_sequences_and_empty_lines() {
        assert_eq!(
            clean_agent_diagnostic("\u{1b}[2m2026-12-18\u{1b}[0m \u{1b}[31mERROR\u{1b}[0m"),
            Some("2026-12-18 ERROR".into())
        );
        assert_eq!(clean_agent_diagnostic("\u{1b}[31m\u{1b}[0m  \n"), None);
    }

    #[test]
    fn a_reported_transport_error_is_not_replaced_by_a_generic_eof_error() {
        assert!(should_report_early_eof(None, false, false, false));
        assert!(!should_report_early_eof(None, false, true, false));
        assert!(!should_report_early_eof(None, false, false, true));
        assert!(!should_report_early_eof(None, true, false, false));
        assert!(!should_report_early_eof(Some(false), false, false, false));
    }

    #[test]
    fn only_consecutive_duplicate_diagnostics_are_suppressed() {
        let mut previous = None;
        assert!(!is_duplicate_diagnostic(&mut previous, "missing key"));
        assert!(is_duplicate_diagnostic(&mut previous, "missing key"));
        assert!(!is_duplicate_diagnostic(&mut previous, "transport failed"));
        assert!(!is_duplicate_diagnostic(&mut previous, "missing key"));
    }
}
