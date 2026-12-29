// Each pipe is private to a window, authorized project and launch id.
use crate::{
    commands::git_actions::{kill_process_tree, shell_command},
    error::{AppError, AppResult},
    state::{assert_inside, resolve_in_root, AppState},
    toolpath,
};
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{self, BufRead, BufReader, Read, Write},
    process::{Child, Stdio},
    sync::{
        mpsc::{self, Receiver, SyncSender, TryRecvError},
        LazyLock,
    },
    thread,
};

const MAX_FRAME: usize = 4 * 1024 * 1024;
type Key = (String, String, String);
static STARTS: Mutex<()> = Mutex::new(());
static JOBS: LazyLock<Mutex<HashMap<Key, Job>>> = LazyLock::new(Default::default);

struct Job {
    child: Child,
    output: Receiver<String>,
    input: Option<SyncSender<Vec<u8>>>,
    exited: bool,
}
impl Drop for Job {
    fn drop(&mut self) {
        if !self.exited {
            kill_process_tree(&mut self.child);
        }
    }
}
pub fn close(owner: Option<&str>, root: Option<&str>) {
    let mut jobs = JOBS.lock();
    let keys: Vec<_> = jobs
        .keys()
        .filter(|(w, r, _)| owner.is_none_or(|v| v == w) && root.is_none_or(|v| v == r))
        .cloned()
        .collect();
    let removed: Vec<_> = keys.iter().filter_map(|k| jobs.remove(k)).collect();
    drop(jobs);
    drop(removed);
}

fn frame(reader: &mut impl BufRead) -> io::Result<String> {
    let mut size = None;
    let mut header = (&mut *reader).take(8192);
    loop {
        let mut line = String::new();
        if header.read_line(&mut line)? == 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        if line.trim().is_empty() {
            break;
        }
        if let Some((key, value)) = line.split_once(':') {
            if key.eq_ignore_ascii_case("Content-Length") {
                size = value.trim().parse::<usize>().ok();
            }
        }
    }
    let mut bytes = vec![
        0;
        size.filter(|n| *n <= MAX_FRAME)
            .ok_or(io::ErrorKind::InvalidData)?
    ];
    reader.read_exact(&mut bytes)?;
    String::from_utf8(bytes).map_err(|_| io::ErrorKind::InvalidData.into())
}
fn stream(pipe: impl Read + Send + 'static, tx: SyncSender<String>, rpc: bool) {
    thread::spawn(move || {
        let mut reader = BufReader::new(pipe);
        if rpc {
            while let Ok(message) = frame(&mut reader) {
                if tx.send(message).is_err() {
                    break;
                }
            }
        } else {
            let mut buf = [0; 8192];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0
                    || tx
                        .send(String::from_utf8_lossy(&buf[..n]).into_owned())
                        .is_err()
                {
                    break;
                }
            }
        }
    });
}
fn invalid() -> AppError {
    AppError::c("dev.invalid")
}

#[tauri::command(async)]
pub fn dev_tool(
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
    root: String,
    id: String,
    action: String,
    data: Value,
) -> AppResult<Value> {
    let owner = window.label();
    let key = (owner.to_owned(), root.clone(), id);
    if action == "stop" {
        // The registered key remains stoppable even if its directory was deleted.
        let job = JOBS.lock().remove(&key);
        drop(job);
        return Ok(Value::Null);
    }
    let base = state.authorize_window(owner, &root)?;
    if action == "start" {
        if !base.is_dir() || base != std::path::Path::new(&root) {
            return Err(invalid());
        }
        let cwd = resolve_in_root(&base, data["cwd"].as_str().unwrap_or(""))?;
        let cwd = crate::paths::canon(&cwd)?;
        assert_inside(&base, &cwd)?;
        let server = data["server"].as_str();
        let mut cmd = if let Some(name) = server {
            let args = match name {
                "typescript-language-server" | "pyright-langserver" => vec!["--stdio".to_owned()],
                "rust-analyzer" | "gopls" => vec![],
                _ => return Err(invalid()),
            };
            let path = toolpath::find_executable(&[name])
                .ok_or_else(|| AppError::p("io.notFound", [("path", name.to_owned())]))?;
            let mut command = toolpath::build_command(&path, &args);
            command.current_dir(cwd);
            #[cfg(unix)]
            {
                use std::os::unix::process::CommandExt;
                command.process_group(0);
            }
            command
        } else {
            let text = data["command"]
                .as_str()
                .filter(|s| !s.trim().is_empty() && s.len() <= 8192)
                .ok_or_else(invalid)?;
            shell_command(text, &cwd)
        };
        if let Some(path) = toolpath::augmented_path() {
            cmd.env("PATH", path);
        }
        cmd.env("NO_COLOR", "1");
        if let Some(vars) = data["env"].as_object() {
            for (name, value) in vars {
                if name.is_empty() || name.contains('=') {
                    return Err(invalid());
                }
                cmd.env(name, value.as_str().ok_or_else(invalid)?);
            }
        }
        let rpc = server.is_some();
        // Check capacity before executing any project code. Other jobs can still drain and stop.
        let _starting = STARTS.lock();
        {
            let jobs = JOBS.lock();
            if jobs.contains_key(&key) || jobs.keys().filter(|k| k.0 == owner).count() >= 10 {
                return Err(invalid());
            }
        }
        state.authorize_window(owner, &root)?;
        let mut child = cmd
            .stdin(if rpc { Stdio::piped() } else { Stdio::null() })
            .stdout(Stdio::piped())
            .stderr(if rpc { Stdio::null() } else { Stdio::piped() })
            .spawn()?;
        let (tx, output) = mpsc::sync_channel(if rpc { 4 } else { 64 });
        if let Some(pipe) = child.stdout.take() {
            stream(pipe, tx.clone(), rpc);
        }
        if let Some(pipe) = child.stderr.take() {
            stream(pipe, tx, false);
        }
        let input = child.stdin.take().map(|mut stdin| {
            let (send, receive) = mpsc::sync_channel::<Vec<u8>>(8);
            thread::spawn(move || {
                for bytes in receive {
                    if write!(stdin, "Content-Length: {}\r\n\r\n", bytes.len())
                        .and_then(|_| stdin.write_all(&bytes))
                        .and_then(|_| stdin.flush())
                        .is_err()
                    {
                        break;
                    }
                }
            });
            send
        });
        let job = Job {
            child,
            output,
            input,
            exited: false,
        };
        let mut jobs = JOBS.lock();
        state.authorize_window(owner, &root)?;
        jobs.insert(key, job);
        return Ok(Value::Null);
    }
    let mut jobs = JOBS.lock();
    let job = jobs.get_mut(&key).ok_or_else(invalid)?;
    match action.as_str() {
        "send" => {
            let bytes = data.to_string().into_bytes();
            if bytes.len() > MAX_FRAME {
                return Err(invalid());
            }
            job.input
                .as_ref()
                .ok_or_else(invalid)?
                .try_send(bytes)
                .map_err(|_| invalid())?;
            Ok(Value::Null)
        }
        "read" => {
            let mut chunks = vec![];
            let mut size = 0;
            let mut done = false;
            let mut code = None;
            while size < 131072 {
                match job.output.try_recv() {
                    Ok(chunk) => {
                        size += chunk.len();
                        chunks.push(chunk);
                    }
                    Err(TryRecvError::Empty) => break,
                    Err(TryRecvError::Disconnected) => {
                        if let Some(status) = job.child.try_wait()? {
                            job.exited = true;
                            done = true;
                            code = status.code();
                            jobs.remove(&key);
                        }
                        break;
                    }
                }
            }
            Ok(json!({"chunks":chunks,"done":done,"code":code}))
        }
        _ => Err(invalid()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_one_frame_and_rejects_unbounded_length() {
        let mut pipe = &b"Content-Length: 2\r\n\r\n{}Content-Length: 99999999\r\n\r\n"[..];
        assert_eq!(frame(&mut pipe).as_deref().ok(), Some("{}"));
        assert!(frame(&mut pipe).is_err());
    }
}
