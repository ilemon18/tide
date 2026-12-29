mod files;
mod protocol;
mod server;
use crate::{
    commands::secrets,
    error::{AppError, AppResult},
    paths,
    state::AppState,
};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, VecDeque},
    path::PathBuf,
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;

#[derive(Clone, Serialize, Deserialize)]
struct Config {
    enabled: bool,
    port: u16,
    permissions: Vec<String>,
}
impl Default for Config {
    fn default() -> Self {
        Self {
            enabled: false,
            port: 17391,
            permissions: ["files", "editor", "navigate", "git", "suggest", "agent"]
                .map(String::from)
                .into(),
        }
    }
}
#[derive(Serialize)]
struct Client {
    name: String,
    calls: u64,
}
struct Pending {
    owner: String,
    root: String,
    session: String,
    rpc: Value,
    tx: oneshot::Sender<Value>,
}
struct Running {
    token: String,
    _shutdown: oneshot::Sender<()>,
    clients: HashMap<String, Client>,
    pending: HashMap<String, Pending>,
    history: VecDeque<Value>,
}
#[derive(Default)]
struct Inner {
    config: Config,
    roots: HashMap<String, String>,
    running: Option<Running>,
    failed: bool,
}
#[derive(Default)]
pub struct Registry(Mutex<Inner>);
impl Registry {
    pub fn active(&self) -> bool {
        self.0.lock().running.is_some()
    }
    pub fn stop(&self) {
        let mut m = self.0.lock();
        m.running.take();
        m.roots.clear();
    }
    pub fn release(&self, owner: &str, root: Option<&str>) {
        let mut m = self.0.lock();
        m.roots
            .retain(|r, o| o != owner || root.is_some_and(|v| v != r));
        if let Some(run) = &mut m.running {
            run.pending
                .retain(|_, p| p.owner != owner || root.is_some_and(|r| r != p.root));
        }
    }
}
fn location(app: &AppHandle) -> AppResult<PathBuf> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|_| AppError::c("io.permissionDenied"))?;
    Ok(dir.join("mcp-local.json"))
}
pub fn restore(app: AppHandle) {
    let Some(config) = location(&app)
        .ok()
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice::<Config>(&b).ok())
    else {
        return;
    };
    let state = app.state::<AppState>();
    let mut m = state.mcp.0.lock();
    m.config = config;
    if m.config.enabled {
        m.failed = start(&app, &mut m, false).is_err();
    }
}
fn start(app: &AppHandle, m: &mut Inner, reset: bool) -> AppResult<()> {
    m.running.take();
    let listener = std::net::TcpListener::bind(("127.0.0.1", m.config.port))?;
    listener.set_nonblocking(true)?;
    let token = secrets::mcp_token(reset)?;
    let (shutdown, rx) = oneshot::channel();
    m.running = Some(Running {
        token,
        _shutdown: shutdown,
        clients: HashMap::new(),
        pending: HashMap::new(),
        history: VecDeque::new(),
    });
    tauri::async_runtime::spawn(server::serve(app.clone(), listener, rx));
    Ok(())
}
pub(crate) fn changed(app: &AppHandle) {
    let _ = app.emit("mcp:changed", ());
}
#[tauri::command]
pub async fn mcp_control(
    app: AppHandle,
    window: tauri::Window,
    action: String,
    data: Value,
) -> AppResult<Value> {
    let state = app.state::<AppState>();
    let mut m = state.mcp.0.lock();
    let invalid = || AppError::c("io.permissionDenied");
    let entries = if m.config.enabled || action == "start" {
        state.window_entries()
    } else {
        Vec::new()
    };
    let key = data.as_str().unwrap_or_default();
    match action.as_str() {
        "status" => {}
        "approved" => {
            return Ok(json!(
                m.roots
                    .get(data["root"].as_str().unwrap_or(""))
                    .is_some_and(|o| o == window.label())
                    && m.config.permissions.iter().any(|p| p == "suggest")
                    && m.running.as_ref().is_some_and(|r| r
                        .clients
                        .contains_key(data["session"].as_str().unwrap_or("")))
            ))
        }
        "token" => return Ok(json!(m.running.as_ref().ok_or_else(invalid)?.token)),
        "valid" => {
            return Ok(json!(m
                .running
                .as_ref()
                .and_then(|r| r.pending.get(key))
                .is_some_and(|p| p.owner == window.label())))
        }
        "reset" => {
            let run = m.running.as_mut().ok_or_else(invalid)?;
            run.token = secrets::mcp_token(true)?;
            run.clients.clear();
            run.pending.clear();
            run.history.clear();
        }
        "disconnect" => {
            if let Some(r) = &mut m.running {
                r.clients.remove(key);
                r.pending.retain(|_, p| p.session != key);
            }
        }
        "root" => {
            let (owner, _) = entries
                .iter()
                .find(|(_, r)| r.to_str() == Some(key))
                .ok_or_else(invalid)?;
            if m.roots.remove(key).is_none() {
                m.roots.insert(key.into(), owner.clone());
            }
            if let Some(r) = &mut m.running {
                r.pending.retain(|_, p| p.root != key);
            }
        }
        "start" | "stop" | "permissions" => {
            if action == "start" && m.running.is_some() {
                return Err(invalid());
            }
            let mut config = m.config.clone();
            if action == "permissions" {
                config.permissions = serde_json::from_value(data.clone()).map_err(|_| invalid())?;
            } else {
                config.enabled = action != "stop";
            }
            if action == "start" {
                config.port = data["port"]
                    .as_u64()
                    .filter(|v| (1024..=65535).contains(v))
                    .ok_or_else(invalid)? as u16;
            }
            let path = location(&app)?;
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            paths::write_atomic(&path, &serde_json::to_vec(&config).map_err(|_| invalid())?)?;
            m.config = config;
            if action == "permissions" {
                if let Some(r) = &mut m.running {
                    r.pending.clear();
                }
            } else if !m.config.enabled {
                m.running.take();
                m.roots.clear();
                m.failed = false;
            } else {
                if action == "start" && m.roots.is_empty() {
                    if let Some((owner, root)) = entries
                        .iter()
                        .find(|(o, r)| o == window.label() && r.to_str() == data["root"].as_str())
                    {
                        m.roots
                            .insert(root.to_string_lossy().into_owned(), owner.clone());
                    }
                }
                if m.running.is_none() || action == "start" {
                    m.failed = start(&app, &mut m, false).is_err();
                }
            }
        }
        _ => return Err(invalid()),
    }
    let run = m.running.as_ref();
    let result = json!({"config":m.config,"running":run.is_some(),"failed":m.failed,"roots":entries.iter().map(|(_,r)|r).collect::<Vec<_>>(),"allowed":m.roots.keys().collect::<Vec<_>>(),"clients":run.map(|r|&r.clients),"history":run.map(|r|&r.history)});
    drop(m);
    if action != "status" {
        changed(&app);
    }
    Ok(result)
}
#[tauri::command]
pub fn mcp_reply(
    state: tauri::State<'_, AppState>,
    window: tauri::Window,
    id: String,
    value: Value,
) {
    let mut m = state.mcp.0.lock();
    if let Some(run) = &mut m.running {
        if run
            .pending
            .get(&id)
            .is_some_and(|p| p.owner == window.label())
        {
            if let Some(p) = run.pending.remove(&id) {
                let _ = p.tx.send(value);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn release_cancels_only_the_matching_window_then_stop_closes_listener() {
        let registry = Registry::default();
        let (shutdown, mut stopped) = oneshot::channel();
        let mut m = registry.0.lock();
        let mut pending = HashMap::new();
        for owner in ["one", "two"] {
            let root = format!("/{owner}");
            m.roots.insert(root.clone(), owner.into());
            let (tx, _) = oneshot::channel();
            pending.insert(
                owner.into(),
                Pending {
                    owner: owner.into(),
                    root,
                    session: "a".into(),
                    rpc: json!(1),
                    tx,
                },
            );
        }
        m.running = Some(Running {
            _shutdown: shutdown,
            token: String::new(),
            clients: HashMap::new(),
            pending,
            history: VecDeque::new(),
        });
        drop(m);
        registry.release("one", Some("/two"));
        assert_eq!(registry.0.lock().roots.len(), 2);
        registry.release("one", None);
        assert_eq!(registry.0.lock().roots.len(), 1);
        assert_eq!(registry.0.lock().running.as_ref().unwrap().pending.len(), 1);
        registry.stop();
        assert!(!registry.active());
        assert!(matches!(
            stopped.try_recv(),
            Err(oneshot::error::TryRecvError::Closed)
        ));
    }
}
