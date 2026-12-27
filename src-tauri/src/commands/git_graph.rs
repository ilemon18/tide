//! Bounded, cancellable Git history reads with short-lived file page lookahead.
use super::git::{git_cmd, run_text_with_timeout, GitHooksDisabled};
use crate::{
    error::{AppError, AppResult},
    state::AppState,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    io::{BufRead, BufReader, Read, Write},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
use tauri::{Manager, State, Window};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ProfileLimits {
    pub page: usize,
    pub refs: usize,
    pub output_bytes: usize,
    pub layout_seed_commits: usize,
    pub rebase_commits: usize,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct GitLimits {
    pub normal: ProfileLimits,
    pub light: ProfileLimits,
    pub read_jobs: usize,
    pub read_timeout_seconds: u64,
    pub operation_timeout_seconds: u64,
    pub stderr_bytes: usize,
    pub rebase_message_bytes: usize,
    pub rebase_plan_bytes: usize,
}
pub(super) fn limits() -> &'static GitLimits {
    static LIMITS: std::sync::OnceLock<GitLimits> = std::sync::OnceLock::new();
    LIMITS.get_or_init(|| {
        serde_json::from_str(include_str!("../../../src/lib/gitUiLimits.json"))
            .expect("static Git limits")
    })
}
pub(super) fn profile(light: bool) -> &'static ProfileLimits {
    if light {
        &limits().light
    } else {
        &limits().normal
    }
}
pub struct GitReadJob {
    pub owner: String,
    pub root: String,
    pub cancel: AtomicBool,
}
fn matches_read_job(job: &GitReadJob, owner: Option<&str>, root: Option<&str>) -> bool {
    owner.is_none_or(|owner| job.owner == owner) && root.is_none_or(|root| job.root == root)
}
pub fn cancel_matching(state: &AppState, owner: Option<&str>, root: Option<&str>) {
    for job in state.git_reads.lock().values() {
        if matches_read_job(job, owner, root) {
            job.cancel.store(true, Ordering::Relaxed);
        }
    }
    let mut pages = state.graph_file_pages.lock();
    if pages.as_ref().is_some_and(|p| {
        owner.is_none_or(|o| p.owner == o) && root.is_none_or(|r| p.root == r)
    }) {
        *pages = None;
    }
}
pub(super) struct ReadGuard<'a> {
    state: &'a AppState,
    key: String,
    pub(super) job: Arc<GitReadJob>,
}
impl Drop for ReadGuard<'_> {
    fn drop(&mut self) {
        let mut jobs = self.state.git_reads.lock();
        if jobs
            .get(&self.key)
            .is_some_and(|job| Arc::ptr_eq(job, &self.job))
        {
            jobs.remove(&self.key);
        }
    }
}
pub(super) fn read_job<'a>(
    state: &'a AppState,
    window: &Window,
    root: &str,
    id: &str,
) -> AppResult<ReadGuard<'a>> {
    if id.is_empty() || id.len() > 160 {
        return Err(AppError::c("git.invalidQuery"));
    }
    let owner = window.label().to_owned();
    let key = format!("{owner}:{id}");
    let mut jobs = state.git_reads.lock();
    if let Some(old) = jobs.remove(&key) {
        old.cancel.store(true, Ordering::Relaxed);
    }
    if jobs.values().filter(|job| job.owner == owner).count() >= limits().read_jobs {
        return Err(AppError::c("git.readBusy"));
    }
    let job = Arc::new(GitReadJob {
        owner,
        root: root.into(),
        cancel: AtomicBool::new(false),
    });
    jobs.insert(key.clone(), job.clone());
    drop(jobs);
    let guard = ReadGuard { state, key, job };
    if !root.is_empty() {
        super::git::require_work_repo(root)?;
    }
    Ok(guard)
}
#[tauri::command]
pub fn git_cancel_read(state: State<'_, AppState>, window: Window, request_id: String) {
    if let Some(job) = state
        .git_reads
        .lock()
        .get(&format!("{}:{request_id}", window.label()))
    {
        job.cancel.store(true, Ordering::Relaxed);
    }
}
pub(super) fn valid_sha(sha: &str) -> AppResult<()> {
    if !matches!(sha.len(), 40 | 64) || !sha.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err(AppError::c("git.invalidSha"));
    }
    Ok(())
}
/// Drain a pipe without ever retaining more than the cap.
fn capped<R: Read>(mut pipe: R, cap: usize) -> std::io::Result<Vec<u8>> {
    let mut data = Vec::new();
    (&mut pipe).take(cap as u64).read_to_end(&mut data)?;
    std::io::copy(&mut pipe, &mut std::io::sink())?;
    Ok(data)
}
pub(super) fn bounded(
    root: &str,
    args: &[String],
    cap: usize,
    cancel: Option<&AtomicBool>,
) -> AppResult<Vec<u8>> {
    let mut command = git_cmd(root);
    command.args(args);
    run_command(&mut command, root, args, cap, cancel, None)
}
pub(super) fn bounded_without_hooks(
    root: &str,
    args: &[String],
    cap: usize,
    cancel: Option<&AtomicBool>,
) -> AppResult<Vec<u8>> {
    let hooks = GitHooksDisabled::new()?;
    let mut command = git_cmd(root);
    hooks.configure(&mut command);
    command.args(args);
    run_command(&mut command, root, args, cap, cancel, None)
}
/// Each command owns a process group, including its credential/SSH/editor helpers.
#[cfg(unix)]
fn isolate(command: &mut Command) {
    use std::os::unix::process::CommandExt;
    command.process_group(0);
}
#[cfg(not(unix))]
fn isolate(_command: &mut Command) {}
fn kill_group(child: &mut std::process::Child) {
    #[cfg(unix)]
    unsafe {
        libc::kill(-(child.id() as i32), libc::SIGKILL);
    }
    #[cfg(windows)]
    {
        let _ = crate::proc::command("taskkill")
            .args(["/PID", &child.id().to_string(), "/T", "/F"])
            .status();
    }
    let _ = child.kill();
}
/// Reader closures retain only their page; cancellation always kills and joins every pipe reader.
pub(super) fn stream<T: Send + 'static>(
    command: &mut Command,
    root: &str,
    args: &[String],
    cancel: Option<&AtomicBool>,
    input: Option<&[u8]>,
    seconds: u64,
    enough: Arc<AtomicBool>,
    reader: impl FnOnce(std::process::ChildStdout) -> std::io::Result<T> + Send + 'static,
) -> AppResult<T> {
    isolate(command);
    command.stdin(if input.is_some() {
        Stdio::piped()
    } else {
        Stdio::null()
    });
    let mut child = command
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| AppError::c("git.spawnFailed"))?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| AppError::c("git.spawnFailed"))?;
    let out = std::thread::spawn(move || reader(stdout));
    let err = std::thread::spawn(move || capped(stderr, limits().stderr_bytes));
    let writer = input.map(|input| {
        let input = input.to_vec();
        let pipe = child.stdin.take();
        std::thread::spawn(move || {
            if let Some(mut pipe) = pipe {
                let _ = pipe.write_all(&input);
            }
        })
    });
    let deadline = Instant::now() + Duration::from_secs(seconds);
    let mut stopped = None;
    let status = loop {
        if enough.load(Ordering::Relaxed)
            || cancel.is_some_and(|flag| flag.load(Ordering::Relaxed))
            || Instant::now() > deadline
        {
            if !enough.load(Ordering::Relaxed) {
                stopped = Some(if Instant::now() > deadline {
                    "git.readTimeout"
                } else {
                    "git.readCancelled"
                });
            }
            kill_group(&mut child);
            break child.wait();
        }
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status),
            Ok(None) => std::thread::sleep(Duration::from_millis(10)),
            Err(error) => {
                kill_group(&mut child);
                let _ = child.wait();
                break Err(error);
            }
        }
    };
    // A helper must not hold a pipe after its parent exits.
    kill_group(&mut child);
    let output = out.join().map_err(|_| AppError::c("git.readFailed"))??;
    let error = err.join().map_err(|_| AppError::c("git.readFailed"))??;
    if let Some(writer) = writer {
        let _ = writer.join();
    }
    if let Some(code) = stopped {
        return Err(AppError::c(code));
    }
    let status = status?;
    if !status.success() && !enough.load(Ordering::Relaxed) {
        return Err(AppError::git(
            root,
            args,
            status.code(),
            String::from_utf8_lossy(&error).trim(),
        ));
    }
    Ok(output)
}
pub(super) fn run_command_timeout(
    command: &mut Command,
    root: &str,
    args: &[String],
    cap: usize,
    cancel: Option<&AtomicBool>,
    input: Option<&[u8]>,
    seconds: u64,
) -> AppResult<Vec<u8>> {
    let output = stream(
        command,
        root,
        args,
        cancel,
        input,
        seconds,
        Arc::new(AtomicBool::new(false)),
        move |stdout| capped(stdout, cap + 1),
    )?;
    if output.len() > cap {
        return Err(AppError::c("git.outputLimit"));
    }
    Ok(output)
}
pub(super) fn run_command(
    command: &mut Command,
    root: &str,
    args: &[String],
    cap: usize,
    cancel: Option<&AtomicBool>,
    input: Option<&[u8]>,
) -> AppResult<Vec<u8>> {
    run_command_timeout(
        command,
        root,
        args,
        cap,
        cancel,
        input,
        limits().read_timeout_seconds,
    )
}
pub(super) fn strings(args: &[&str]) -> Vec<String> {
    args.iter().map(|value| (*value).into()).collect()
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphRef {
    pub name: String,
    pub kind: String,
    pub sha: String,
    pub head: bool,
    pub remote_head: bool,
    pub ahead: u32,
    pub behind: u32,
}

pub(super) fn tracking_counts(value: &str) -> (u32, u32) {
    let mut ahead = 0;
    let mut behind = 0;
    for part in value.trim().trim_start_matches('[').trim_end_matches(']').split(", ") {
        if let Some(count) = part.strip_prefix("ahead ").and_then(|count| count.parse().ok()) {
            ahead = count;
        } else if let Some(count) = part.strip_prefix("behind ").and_then(|count| count.parse().ok()) {
            behind = count;
        }
    }
    (ahead, behind)
}

fn ref_priority(kind: &str, head: bool, remote_head: bool) -> u8 {
    if head { 0 } else if kind == "local" { 1 } else if remote_head { 2 } else if kind == "remote" { 3 } else { 4 }
}
const GRAPH_REF_PRIORITY_COUNT: usize = 5;
type RankedGraphRef = (usize, GraphRef);
type GraphRefBuckets = [Vec<RankedGraphRef>; GRAPH_REF_PRIORITY_COUNT];

fn retain_graph_ref(
    buckets: &mut GraphRefBuckets,
    count: &mut usize,
    bytes: &mut usize,
    next_order: &mut usize,
    reference: GraphRef,
    max: usize,
    byte_cap: usize,
) {
    let priority = ref_priority(&reference.kind, reference.head, reference.remote_head) as usize;
    if priority >= buckets.len() { return }
    let size = reference.name.len() + reference.sha.len() + 80;

    while *count >= max || (*bytes).saturating_add(size) > byte_cap {
        let Some(worst) = buckets.iter().rposition(|items| !items.is_empty()) else { break };
        if priority >= worst { break }
        let (_, removed) = buckets[worst].pop().expect("nonempty graph-ref bucket");
        *count -= 1;
        *bytes = bytes.saturating_sub(removed.name.len() + removed.sha.len() + 80);
    }
    if *count >= max || (*bytes).saturating_add(size) > byte_cap { return }

    buckets[priority].push((*next_order, reference));
    *next_order += 1;
    *count += 1;
    *bytes += size;
}

fn ordered_graph_refs(buckets: GraphRefBuckets) -> Vec<GraphRef> {
    let mut refs: Vec<_> = buckets.into_iter().flatten().collect();
    refs.sort_unstable_by_key(|(order, _)| *order);
    refs.into_iter().map(|(_, reference)| reference).collect()
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphCommit {
    pub sha: String,
    pub parents: Vec<String>,
    pub subject: String,
    pub author: String,
    pub email: String,
    pub time: i64,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphLayoutSeedCommit {
    pub sha: String,
    pub parents: Vec<String>,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphLayoutLane {
    pub sha: String,
    pub color_lane: usize,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphPage {
    pub commits: Vec<GraphCommit>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub layout_seed: Option<Vec<GraphLayoutSeedCommit>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub layout_lanes: Option<Vec<GraphLayoutLane>>,
    pub refs: Vec<GraphRef>,
    pub head: String,
    pub branch: String,
    pub baseline: Option<String>,
    pub snapshot: String,
    pub offset: usize,
    pub has_more: bool,
    pub total: Option<usize>,
    pub branches: Vec<String>,
}
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphQuery {
    pub scope: String,
    pub remote: bool,
    #[serde(default)]
    pub related_remotes: bool,
    #[serde(default)]
    pub tags: Option<bool>,
    #[serde(default)]
    pub remote_tags: Option<bool>,
    pub ascending: bool,
    pub search: String,
    pub offset: usize,
    pub limit: usize,
    pub snapshot: Option<String>,
    pub light: bool,
    #[serde(default)]
    pub include_layout_seed: bool,
    pub branch: Option<String>,
    pub total: Option<usize>,
    #[serde(default)]
    pub locate: Option<String>,
    #[serde(default)]
    pub include_locate_target: bool,
    #[serde(default)]
    pub to_end: bool,
}
fn read_refs(
    root: &str,
    query: &GraphQuery,
    cancel: &AtomicBool,
    commit_shas: Option<HashSet<String>>,
) -> AppResult<(Vec<GraphRef>, Vec<String>, Vec<String>, String, String, String)> {
    let args = strings(&[
        "for-each-ref",
        "--format=%(objectname)%00%(refname)%00%(*objectname)%00%(HEAD)%00%(symref)%00%(upstream:track)%00%(upstream)",
        "refs/heads",
        "refs/remotes",
        "refs/tags",
        "refs/tide/remote-tags",
    ]);
    let mut command = git_cmd(root);
    command.args(&args);
    let max = profile(query.light).refs;
    let byte_cap = profile(query.light).output_bytes;
    let show_remote = query.remote;
    let show_tags = query.tags.unwrap_or(true);
    let show_remote_tags = query.remote_tags.unwrap_or(query.remote);
    let related_only = query.related_remotes;
    let collect_branches = query.snapshot.is_none() && commit_shas.is_none();
    let search = query.search.to_lowercase();
    let (refs, branches, related, digest) = stream(
        &mut command,
        root,
        &args,
        Some(cancel),
        None,
        limits().read_timeout_seconds,
        Arc::new(AtomicBool::new(false)),
        move |stdout| {
            let mut reader = BufReader::new(stdout);
            let mut refs: GraphRefBuckets = std::array::from_fn(|_| Vec::new());
            let mut related = HashSet::<String>::new();
            let mut branches: Vec<String> = Vec::new();
            let mut refs_bytes = 0usize;
            let mut refs_count = 0usize;
            let mut ref_order = 0usize;
            let mut branches_bytes = 0usize;
            let mut digest = Sha256::new();
            while let Some(line) = record(&mut reader, b'\n', 16 * 1024)? {
                digest.update(&line);
                digest.update(b"\n");
                let text = String::from_utf8_lossy(&line);
                let parts: Vec<_> = text.split('\0').collect();
                if parts.len() < 2 {
                    continue;
                }
                let (kind, name) = if let Some(name) = parts[1].strip_prefix("refs/heads/") {
                    ("local", name)
                } else if let Some(name) = parts[1].strip_prefix("refs/remotes/") {
                    ("remote", name)
                } else if let Some(name) = parts[1].strip_prefix("refs/tags/") {
                    ("tag", name)
                } else if let Some(name) = parts[1].strip_prefix("refs/tide/remote-tags/") {
                    ("remote-tag", name)
                } else {
                    continue;
                };
                let is_head = parts.get(3) == Some(&"*");
                let remote_head = kind == "remote" && parts.get(4).is_some_and(|symref| !symref.is_empty());
                if collect_branches && kind == "local" {
                    if is_head {
                        branches.retain(|existing| existing != name);
                        if branches.len() >= max {
                            if let Some(removed) = branches.pop() {
                                branches_bytes = branches_bytes.saturating_sub(removed.len());
                            }
                        }
                        if branches_bytes + name.len() <= byte_cap {
                            branches_bytes += name.len();
                            branches.insert(0, name.to_owned());
                        }
                    } else if branches.len() < max && branches_bytes + name.len() <= byte_cap {
                        branches_bytes += name.len();
                        branches.push(name.to_owned());
                    }
                }
                if related_only && kind == "local" {
                    if let Some(upstream) = parts.get(6).filter(|value| value.starts_with("refs/remotes/")) {
                        related.insert((*upstream).to_owned());
                    }
                }
                // Excess decorations are omitted; they never prevent selecting a branch or reading history.
                if kind == "remote" && (!show_remote || related_only && !related.contains(&format!("refs/remotes/{name}"))) {
                    continue;
                }
                if kind == "tag" && !show_tags {
                    continue;
                }
                if kind == "remote-tag" && !show_remote_tags {
                    continue;
                }
                let sha = parts
                    .get(2)
                    .filter(|sha| !sha.is_empty())
                    .copied()
                    .unwrap_or(parts[0]);
                if commit_shas.as_ref().is_some_and(|shas| !shas.contains(sha)) {
                    continue;
                }
                if commit_shas.is_none() && !search.is_empty() && !name.to_lowercase().contains(&search) {
                    continue;
                }
                let (ahead, behind) = if kind == "local" {
                    tracking_counts(parts.get(5).copied().unwrap_or(""))
                } else {
                    (0, 0)
                };
                retain_graph_ref(
                    &mut refs,
                    &mut refs_count,
                    &mut refs_bytes,
                    &mut ref_order,
                    GraphRef {
                        name: name.into(),
                        kind: kind.into(),
                        sha: sha.into(),
                        head: is_head,
                        remote_head,
                        ahead,
                        behind,
                    },
                    max,
                    byte_cap,
                );
            }
            let mut related = related.into_iter().collect::<Vec<_>>();
            related.sort();
            Ok((ordered_graph_refs(refs), branches, related, format!("{:x}", digest.finalize())))
        },
    )?;
    let probe = |args: &[&str]| -> AppResult<String> {
        match bounded(root, &strings(args), 1024, Some(cancel)) {
            Ok(bytes) => Ok(String::from_utf8_lossy(&bytes).trim().to_owned()),
            Err(error)
                if error
                    .params
                    .get("exitCode")
                    .is_some_and(|code| code == "1" || code == "128") =>
            {
                Ok(String::new())
            }
            Err(error) => Err(error),
        }
    };
    let head = probe(&["rev-parse", "--verify", "HEAD"])?;
    let branch = probe(&["symbolic-ref", "--quiet", "--short", "HEAD"])?;
    let snapshot = format!(
        "{:x}",
        Sha256::digest(format!("{head}\n{branch}\n{digest}").as_bytes())
    );
    Ok((refs, branches, related, head, branch, snapshot))
}
/// Read a separator-delimited record while bounding even a pathological commit message.
pub(super) fn record<R: BufRead>(
    reader: &mut R,
    separator: u8,
    cap: usize,
) -> std::io::Result<Option<Vec<u8>>> {
    let mut value = Vec::new();
    loop {
        let buf = reader.fill_buf()?;
        if buf.is_empty() {
            return Ok(if value.is_empty() { None } else { Some(value) });
        }
        let end = buf.iter().position(|c| *c == separator);
        let count = end.unwrap_or(buf.len());
        let room = cap.saturating_sub(value.len());
        value.extend_from_slice(&buf[..count.min(room)]);
        reader.consume(count + usize::from(end.is_some()));
        if end.is_some() {
            return Ok(Some(value));
        }
    }
}
/// NUL-delimited fixed fields remain safe when commit messages contain arbitrary control characters.
fn walk(
    root: &str,
    args: &[String],
    query: &GraphQuery,
    refs: &[GraphRef],
    job: &Arc<GitReadJob>,
    count_only: bool,
    input: Option<&[u8]>,
    locate: Option<&str>,
) -> AppResult<(Vec<GraphCommit>, bool, usize, Option<usize>)> {
    let mut command = git_cmd(root);
    command.args(args);
    let enough = Arc::new(AtomicBool::new(false));
    let done = enough.clone();
    let flag = job.clone();
    let search = query.search.to_lowercase();
    let offset = query.offset;
    let limit = query.limit;
    let cap = profile(query.light).output_bytes;
    let locate = locate.map(str::to_owned);
    let mut tags = HashMap::<String, Vec<String>>::new();
    for reference in refs {
        tags.entry(reference.sha.clone())
            .or_default()
            .push(reference.name.to_lowercase());
    }
    stream(
        &mut command,
        root,
        args,
        Some(&job.cancel),
        input,
        limits().read_timeout_seconds,
        enough,
        move |stdout| {
            let mut reader = BufReader::new(stdout);
            let mut result = Vec::new();
            let mut matched = 0usize;
            let mut bytes = 0;
            loop {
                let mut fields = Vec::new();
                for _ in 0..if search.is_empty() { 6 } else { 8 } {
                    let Some(field) = record(&mut reader, 0, 64 * 1024)? else {
                        return Ok((result, false, matched, None));
                    };
                    fields.push(String::from_utf8_lossy(&field).into_owned());
                }
                fields[0] = fields[0].trim_start_matches('\n').to_owned();
                if flag.cancel.load(Ordering::Relaxed) {
                    return Ok((result, false, matched, None));
                }
                if !search.is_empty()
                    && !fields
                        .iter()
                        .any(|field| field.to_lowercase().contains(&search))
                    && !tags
                        .get(&fields[0])
                        .is_some_and(|names| names.iter().any(|name| name.contains(&search)))
                {
                    continue;
                }
                matched += 1;
                if locate.as_deref() == Some(fields[0].as_str()) {
                    done.store(true, Ordering::Relaxed);
                    return Ok((result, false, matched, Some(matched - 1)));
                }
                if count_only || matched <= offset {
                    continue;
                }
                if result.len() == limit
                    || bytes + fields.iter().take(6).map(String::len).sum::<usize>() > cap
                {
                    done.store(true, Ordering::Relaxed);
                    return Ok((result, true, matched, None));
                }
                bytes += fields.iter().take(6).map(String::len).sum::<usize>();
                result.push(GraphCommit {
                    sha: fields[0].clone(),
                    parents: fields[1]
                        .split_whitespace()
                        .take(64)
                        .map(String::from)
                        .collect(),
                    author: fields[2].chars().take(256).collect(),
                    email: fields[3].chars().take(256).collect(),
                    time: fields[4].parse().unwrap_or(0),
                    subject: fields[5].chars().take(4096).collect(),
                });
            }
        },
    )
}

fn graph_seed_args(args: &[String], format: &str, count: Option<usize>) -> Vec<String> {
    let mut args = args.to_vec();
    if let Some(output_format) = args.iter_mut().find(|arg| arg.starts_with("--format=")) {
        *output_format = format.to_owned();
    }
    if let Some(count) = count {
        let position = args.len().saturating_sub(1);
        args.insert(position, format!("--max-count={count}"));
    }
    args
}

fn graph_seed_contains_baseline(
    root: &str,
    args: &[String],
    job: &Arc<GitReadJob>,
    input: Option<&[u8]>,
    count: usize,
    baseline: &str,
) -> AppResult<bool> {
    if count == 0 || baseline.is_empty() {
        return Ok(false);
    }
    let args = graph_seed_args(args, "--format=%H", Some(count));
    let mut command = git_cmd(root);
    command.args(&args);
    let enough = Arc::new(AtomicBool::new(false));
    let stop = enough.clone();
    let target = baseline.to_owned();
    stream(
        &mut command,
        root,
        &args,
        Some(&job.cancel),
        input,
        limits().read_timeout_seconds,
        enough,
        move |stdout| {
            let mut reader = BufReader::new(stdout);
            let mut line = Vec::new();
            loop {
                line.clear();
                if reader.read_until(b'\n', &mut line)? == 0 {
                    return Ok(false);
                }
                while matches!(line.last(), Some(b'\n' | b'\r')) {
                    line.pop();
                }
                if line == target.as_bytes() {
                    stop.store(true, Ordering::Relaxed);
                    return Ok(true);
                }
            }
        },
    )
}

fn next_graph_layout_color_lane(lanes: &[Option<GraphLayoutLane>]) -> usize {
    let mut color_lane = 0;
    while lanes
        .iter()
        .flatten()
        .any(|lane| lane.color_lane == color_lane)
    {
        color_lane += 1;
    }
    color_lane
}

fn advance_graph_layout_lanes(
    lanes: &mut Vec<Option<GraphLayoutLane>>,
    sha: &str,
    parents: &[String],
) {
    let before = lanes.clone();
    let incoming = before
        .iter()
        .enumerate()
        .filter_map(|(index, lane)| lane.as_ref().filter(|lane| lane.sha == sha).map(|_| index))
        .collect::<Vec<_>>();
    let lane = incoming
        .first()
        .copied()
        .or_else(|| before.iter().position(Option::is_none))
        .unwrap_or(before.len());
    let color_lane = before
        .get(lane)
        .and_then(Option::as_ref)
        .map_or_else(|| next_graph_layout_color_lane(&before), |path| path.color_lane);
    let mut next = before;
    for from in incoming {
        next[from] = None;
    }
    for (parent_index, parent) in parents.iter().enumerate() {
        let matching = if parent_index == 0 {
            None
        } else {
            next.iter()
                .position(|path| path.as_ref().is_some_and(|path| path.sha == *parent))
        };
        let open = next.iter().position(Option::is_none);
        let target = if parent_index == 0 {
            lane
        } else {
            matching.or(open).unwrap_or(next.len())
        };
        if target >= next.len() {
            next.resize_with(target + 1, || None);
        }
        if next[target].is_none() {
            let parent_color_lane = if parent_index == 0 {
                color_lane
            } else {
                next_graph_layout_color_lane(&next)
            };
            next[target] = Some(GraphLayoutLane {
                sha: parent.clone(),
                color_lane: parent_color_lane,
            });
        }
    }
    *lanes = next.into_iter().flatten().take(64).map(Some).collect();
}

fn read_graph_layout_seed_lanes(
    root: &str,
    args: &[String],
    query: &GraphQuery,
    refs: &[GraphRef],
    job: &Arc<GitReadJob>,
    input: Option<&[u8]>,
    count: usize,
    baseline: &str,
) -> AppResult<Option<Vec<GraphLayoutLane>>> {
    if count == 0 {
        return Ok(Some(vec![]));
    }
    let search = query.search.to_lowercase();
    let baseline_in_seed = search.is_empty()
        && graph_seed_contains_baseline(root, args, job, input, count, baseline)?;
    let mut lanes = if baseline_in_seed {
        vec![Some(GraphLayoutLane {
            sha: baseline.to_owned(),
            color_lane: 0,
        })]
    } else {
        vec![]
    };
    let tags = refs.iter().fold(HashMap::<String, Vec<String>>::new(), |mut tags, reference| {
        tags.entry(reference.sha.clone())
            .or_default()
            .push(reference.name.to_lowercase());
        tags
    });
    let format = if search.is_empty() {
        "--format=%H%x00%P%x00"
    } else {
        "--format=%H%x00%P%x00%an%x00%ae%x00%ct%x00%s%x00%B%x00%D%x00"
    };
    let args = graph_seed_args(args, format, search.is_empty().then_some(count));
    let mut command = git_cmd(root);
    command.args(&args);
    let enough = Arc::new(AtomicBool::new(false));
    let stop = enough.clone();
    let mut processed = 0usize;
    let result = stream(
        &mut command,
        root,
        &args,
        Some(&job.cancel),
        input,
        limits().read_timeout_seconds,
        enough,
        move |stdout| {
            let mut reader = BufReader::new(stdout);
            while processed < count {
                let Some(sha) = record(&mut reader, 0, 64 * 1024)? else {
                    break;
                };
                let Some(parents) = record(&mut reader, 0, 64 * 1024)? else {
                    return Err(std::io::Error::new(
                        std::io::ErrorKind::UnexpectedEof,
                        "incomplete git layout record",
                    ));
                };
                let mut fields = vec![sha, parents];
                for _ in 2..if search.is_empty() { 2 } else { 8 } {
                    let Some(field) = record(&mut reader, 0, 64 * 1024)? else {
                        return Err(std::io::Error::new(
                            std::io::ErrorKind::UnexpectedEof,
                            "incomplete git layout record",
                        ));
                    };
                    fields.push(field);
                }
                let sha = String::from_utf8_lossy(&fields[0])
                    .trim_start_matches('\n')
                    .to_owned();
                if !search.is_empty()
                    && !fields
                        .iter()
                        .any(|field| String::from_utf8_lossy(field).to_lowercase().contains(&search))
                    && !tags
                        .get(&sha)
                        .is_some_and(|names| names.iter().any(|name| name.contains(&search)))
                {
                    continue;
                }
                let parents = String::from_utf8_lossy(&fields[1])
                    .split_whitespace()
                    .take(64)
                    .map(str::to_owned)
                    .collect::<Vec<_>>();
                advance_graph_layout_lanes(&mut lanes, &sha, &parents);
                processed += 1;
            }
            if processed == count {
                stop.store(true, Ordering::Relaxed);
            }
            Ok((lanes, processed))
        },
    )?;
    if result.1 != count {
        return Ok(None);
    }
    Ok(Some(result.0.into_iter().flatten().collect()))
}

#[tauri::command(async)]
pub fn git_graph_page(
    state: State<'_, AppState>,
    window: Window,
    root: String,
    request_id: String,
    query: GraphQuery,
) -> AppResult<GraphPage> {
    let root = state
        .authorize_window(window.label(), &root)?
        .to_string_lossy()
        .into_owned();
    if !["all", "local", "current", "branch"].contains(&query.scope.as_str())
        || query.search.len() > 512
        || query.limit == 0
        || query.limit > profile(query.light).page
        || query.locate.as_deref().is_some_and(|target| valid_sha(target).is_err())
    {
        return Err(AppError::c("git.invalidQuery"));
    }
    let guard = read_job(&state, &window, &root, &request_id)?;
    read_graph_page(&root, query, &guard.job)
}
fn read_graph_page(
    root: &str,
    mut query: GraphQuery,
    job: &Arc<GitReadJob>,
) -> AppResult<GraphPage> {
    let (refs, branches, related_remotes, head, branch, snapshot) =
        read_refs(root, &query, &job.cancel, None)?;
    let baseline = if query.scope == "branch" {
        query.branch.as_deref().and_then(|name| {
            refs.iter()
                .find(|reference| {
                    (reference.kind == "local" && reference.name == name)
                        || (reference.kind == "remote"
                            && format!("refs/remotes/{}", reference.name) == name)
                })
                .map(|reference| reference.sha.clone())
        })
    } else {
        (!head.is_empty()).then(|| head.clone())
    };
    if !query.to_end && query.snapshot.as_ref().is_some_and(|old| old != &snapshot) {
        return Err(AppError::c("git.graphChanged"));
    }
    if head.is_empty() && refs.is_empty() {
        return Ok(GraphPage {
            commits: vec![],
            layout_seed: None,
            layout_lanes: None,
            refs,
            branches,
            head,
            branch,
            baseline,
            snapshot,
            offset: query.offset,
            has_more: false,
            total: Some(0),
        });
    }
    let format = if query.search.is_empty() {
        "--format=%H%x00%P%x00%an%x00%ae%x00%ct%x00%s%x00"
    } else {
        "--format=%H%x00%P%x00%an%x00%ae%x00%ct%x00%s%x00%B%x00%D%x00"
    };
    let mut args = strings(&["log", "--date-order", "--no-show-signature", format]);
    if !query.search.is_empty() {
        args.extend(strings(&["--decorate=full", "--decorate-refs=refs/tags/*"]));
    }
    if query.scope == "branch" {
        let name = query
            .branch
            .as_ref()
            .filter(|name| !name.is_empty() && name.len() <= 1024)
            .ok_or_else(|| AppError::c("git.invalidBranch"))?;
        let reference = if let Some(remote) = name.strip_prefix("refs/remotes/") {
            let reference = format!("refs/remotes/{remote}");
            bounded(
                root,
                &strings(&["check-ref-format", &reference]),
                1024,
                Some(&job.cancel),
            )?;
            reference
        } else {
            let reference = format!("refs/heads/{name}");
            bounded(
                root,
                &strings(&["check-ref-format", &reference]),
                1024,
                Some(&job.cancel),
            )?;
            reference
        };
        args.push(reference);
    } else if query.scope == "current" {
        if head.is_empty() {
            return Err(AppError::c("git.noCommitToReset"));
        }
        args.push("HEAD".into());
    } else {
        args.push("--branches".into());
        if query.scope == "all" {
            if query.remote {
                if query.related_remotes {
                    args.push("--stdin".into());
                } else {
                    args.push("--remotes".into());
                }
            }
            if query.tags.unwrap_or(true) {
                args.push("--tags".into());
            }
            if query.remote_tags.unwrap_or(query.remote) {
                args.push("--glob=refs/tide/remote-tags/*".into());
            }
        }
        if branch.is_empty() && !head.is_empty() {
            args.push("HEAD".into());
        }
    }
    // A full-SHA search is also used by graph navigation from branch/tag pickers. Add that
    // commit as a revision root so the exact target remains reachable under narrower scopes.
    if valid_sha(&query.search).is_ok() {
        let object = format!("{}^{{commit}}", query.search);
        if run_text_with_timeout(root, &["cat-file", "-e", &object])?.0 {
            args.push(query.search.clone());
        }
    }
    if let Some(target) = query.locate.as_deref() {
        valid_sha(target)?;
        let object = format!("{target}^{{commit}}");
        if !run_text_with_timeout(root, &["cat-file", "-e", &object])?.0 {
            return Err(AppError::c("git.graphChanged"));
        }
        // Ordinary locate queries must stay inside their selected filter. Only
        // an explicit reference jump in All scope may add its target as a root;
        // sort/filter anchors fall back to the active tip when excluded.
        if query.scope == "all" && query.include_locate_target {
            args.push(target.to_owned());
        }
    }
    args.push("--".into());
    let related_input = if query.remote && query.related_remotes && query.scope == "all" {
        Some(format!("{}\n", related_remotes.join("\n")).into_bytes())
    } else {
        None
    };
    let input = related_input.as_deref();
    let mut located_index = None;
    let total = if query.ascending || query.to_end {
        if !query.to_end && query.snapshot.is_some() && query.locate.is_none() {
            query.total
        } else {
            let (_, _, count, _) = walk(root, &args, &query, &refs, job, true, input, None)?;
            if let Some(target) = query.locate.as_deref() {
                located_index = walk(root, &args, &query, &refs, job, true, input, Some(target))?.3;
            }
            Some(count)
        }
    } else {
        if let Some(target) = query.locate.as_deref() {
            located_index = walk(root, &args, &query, &refs, job, true, input, Some(target))?.3;
        }
        None
    };
    let count = total.unwrap_or(0);
    let original_offset = if query.to_end {
        count.saturating_sub(1) / query.limit * query.limit
    } else {
        located_index.map_or(query.offset, |index| {
            let display_index = if query.ascending {
                count.saturating_sub(index + 1)
            } else {
                index
            };
            display_index / query.limit * query.limit
        })
    };
    if query.ascending {
        query.offset = count.saturating_sub(original_offset.saturating_add(query.limit));
        query.limit = query.limit.min(count.saturating_sub(original_offset));
    } else {
        query.offset = original_offset;
    }
    let mut layout_lanes = None;
    let layout_seed = if query.include_layout_seed {
        let seed_count = if query.ascending {
            query.offset
        } else {
            original_offset
        };
        if seed_count == 0 {
            Some(vec![])
        } else if seed_count > profile(query.light).layout_seed_commits {
            layout_lanes = read_graph_layout_seed_lanes(
                root,
                &args,
                &query,
                &refs,
                job,
                input,
                seed_count,
                baseline.as_deref().unwrap_or(""),
            )?;
            None
        } else {
            let mut seed_query = query.clone();
            seed_query.ascending = false;
            seed_query.offset = 0;
            seed_query.limit = seed_count;
            seed_query.total = None;
            seed_query.include_layout_seed = false;
            seed_query.locate = None;
            let (seed_commits, _, _, _) =
                walk(root, &args, &seed_query, &refs, job, false, input, None)?;
            if seed_commits.len() == seed_count {
                Some(
                    seed_commits
                        .into_iter()
                        .map(|commit| GraphLayoutSeedCommit {
                            sha: commit.sha,
                            parents: commit.parents,
                        })
                        .collect(),
                )
            } else {
                layout_lanes = read_graph_layout_seed_lanes(
                    root,
                    &args,
                    &query,
                    &refs,
                    job,
                    input,
                    seed_count,
                    baseline.as_deref().unwrap_or(""),
                )?;
                None
            }
        }
    } else {
        None
    };
    let (mut commits, more, _) = if query.limit == 0 {
        (vec![], false, 0)
    } else {
        let (commits, more, matched, _) = walk(root, &args, &query, &refs, job, false, input, None)?;
        (commits, more, matched)
    };
    if query.ascending {
        commits.reverse();
    }
    let has_more = if query.ascending {
        original_offset.saturating_add(commits.len()) < count
    } else {
        more
    };
    let include_refs = query.snapshot.is_none();
    let decorations = if commits.is_empty() {
        vec![]
    } else {
        let shas = commits.iter().map(|commit| commit.sha.clone()).collect();
        let (decorations, _, _, _, _, after) = read_refs(root, &query, &job.cancel, Some(shas))?;
        if after != snapshot {
            return Err(AppError::c("git.graphChanged"));
        }
        decorations
    };
    Ok(GraphPage {
        commits,
        layout_seed,
        layout_lanes,
        refs: decorations,
        branches: if include_refs { branches } else { vec![] },
        head,
        branch,
        baseline,
        snapshot,
        offset: original_offset,
        has_more,
        total,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphDetail {
    pub sha: String,
    pub parents: Vec<String>,
    pub author: String,
    pub email: String,
    pub time: i64,
    pub author_time: i64,
    pub subject: String,
    pub body: String,
}
#[tauri::command(async)]
pub fn git_graph_detail(
    state: State<'_, AppState>,
    window: Window,
    root: String,
    request_id: String,
    sha: String,
) -> AppResult<GraphDetail> {
    let root = state
        .authorize_window(window.label(), &root)?
        .to_string_lossy()
        .into_owned();
    valid_sha(&sha)?;
    let guard = read_job(&state, &window, &root, &request_id)?;
    let data = bounded(
        &root,
        &strings(&[
            "show",
            "--no-show-signature",
            "-s",
            "--format=%H%x00%P%x00%an%x00%ae%x00%ct%x00%at%x00%s%x00%b",
            &sha,
            "--",
        ]),
        64 * 1024,
        Some(&guard.job.cancel),
    )?;
    let text = String::from_utf8_lossy(&data);
    let parts: Vec<_> = text.splitn(8, '\0').collect();
    if parts.len() != 8 {
        return Err(AppError::c("git.readFailed"));
    }
    Ok(GraphDetail {
        sha: parts[0].into(),
        parents: parts[1].split_whitespace().map(String::from).collect(),
        author: parts[2].into(),
        email: parts[3].into(),
        time: parts[4].parse().unwrap_or(0),
        author_time: parts[5].parse().unwrap_or(0),
        subject: parts[6].into(),
        body: parts[7].trim_end().into(),
    })
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphFiles {
    pub files: Vec<super::git::GitFile>,
    pub has_more: bool,
}
// One bounded continuation for the most recently paged commit across all windows.
// Keep first-page latency unchanged. Read ahead only after explicit pagination.
const FILE_PAGE_TTL: Duration = Duration::from_secs(30);
const FILE_PAGE_BYTES: usize = 256 * 1024;

pub(crate) struct FilePages {
    owner: String,
    root: String,
    args: Vec<String>,
    start: usize,
    files: Vec<super::git::GitFile>,
    more: bool,
    created: Instant,
}

impl FilePages {
    fn page(&self, owner: &str, root: &str, args: &[String], offset: usize, limit: usize) -> Option<GraphFiles> {
        if self.owner != owner || self.root != root || self.args.as_slice() != args || self.created.elapsed() >= FILE_PAGE_TTL {
            return None;
        }
        let remaining = self.files.get(offset.checked_sub(self.start)?..)?;
        if remaining.len() < limit && self.more {
            return None;
        }
        Some(GraphFiles {
            files: remaining[..limit.min(remaining.len())].to_vec(),
            has_more: self.more || remaining.len() > limit,
        })
    }
}

fn read_file_pages(
    mut reader: impl BufRead,
    offset: usize,
    limit: usize,
    done: &AtomicBool,
) -> std::io::Result<(Vec<super::git::GitFile>, bool)> {
    let mut files = Vec::new();
    let mut extra_bytes = 0;
    // Drain the prefix without allocating path/status buffers for discarded records.
    for _ in 0..offset {
        if record(&mut reader, 0, 0)?.is_none() || record(&mut reader, 0, 0)?.is_none() {
            return Ok((files, false));
        }
    }
    while let Some(status) = record(&mut reader, 0, 32)? {
        let Some(path) = record(&mut reader, 0, 16 * 1024)? else { break };
        let file = super::git::GitFile {
            path: String::from_utf8_lossy(&path).into_owned(),
            old_path: None,
            status: String::from_utf8_lossy(&status).into_owned(),
        };
        if files.len() >= limit {
            extra_bytes += file.path.capacity() + file.status.capacity() + std::mem::size_of_val(&file);
            if offset == 0 || files.len() >= limit * 3 || extra_bytes > FILE_PAGE_BYTES {
                done.store(true, Ordering::Relaxed);
                return Ok((files, true));
            }
        }
        files.push(file);
    }
    Ok((files, false))
}

#[tauri::command(async)]
pub fn git_graph_files(
    state: State<'_, AppState>,
    window: Window,
    root: String,
    request_id: String,
    sha: String,
    parent: Option<String>,
    offset: usize,
    limit: usize,
) -> AppResult<GraphFiles> {
    let root = state
        .authorize_window(window.label(), &root)?
        .to_string_lossy()
        .into_owned();
    valid_sha(&sha)?;
    if limit == 0 || limit > 200 {
        return Err(AppError::c("git.invalidQuery"));
    }
    let guard = read_job(&state, &window, &root, &request_id)?;
    let mut args = strings(&[
        "diff-tree",
        "--root",
        "--no-commit-id",
        "--name-status",
        "--no-renames",
        "-r",
        "-z",
    ]);
    if let Some(parent) = parent {
        valid_sha(&parent)?;
        args.push(parent);
    }
    args.push(sha);
    args.push("--".into());
    let owner = window.label();
    if offset > 0 {
        let cache = state.graph_file_pages.lock();
        if guard.job.cancel.load(Ordering::Relaxed) {
            return Err(AppError::c("git.readCancelled"));
        }
        if let Some(page) = cache.as_ref().and_then(|p| p.page(owner, &root, &args, offset, limit)) {
            return Ok(page);
        }
    }
    let mut command = git_cmd(&root);
    command.args(&args);
    let enough = Arc::new(AtomicBool::new(false));
    let done = enough.clone();
    let (mut files, more) = stream(
        &mut command,
        &root,
        &args,
        Some(&guard.job.cancel),
        None,
        limits().read_timeout_seconds,
        enough,
        move |stdout| read_file_pages(BufReader::new(stdout), offset, limit, &done),
    )?;
    let has_more = more || files.len() > limit;
    if files.len() > limit {
        let mut cache = state.graph_file_pages.lock();
        if guard.job.cancel.load(Ordering::Relaxed) {
            return Err(AppError::c("git.readCancelled"));
        }
        *cache = Some(FilePages {
            owner: owner.to_owned(), root, args, start: offset + limit,
            files: files.split_off(limit), more, created: Instant::now(),
        });
    }
    Ok(GraphFiles { files, has_more })
}

#[tauri::command(async)]
pub fn git_graph_diff(
    state: State<'_, AppState>,
    window: Window,
    root: String,
    request_id: String,
    sha: String,
    parent: Option<String>,
    rel: String,
    expanded: Option<bool>,
) -> AppResult<super::git::GitDiffFull> {
    let expanded = expanded.unwrap_or(false);
    let preview = super::git::diff_preview_limits(window.app_handle(), expanded);
    // A small patch can come from large blobs. Bound Git's inputs separately from its output.
    let blob_limit = if expanded {
        preview.bytes * super::git::preview_defaults().expanded_blob_multiplier
    } else {
        profile(false).output_bytes
    };
    let root_path = state.authorize(&root)?;
    valid_sha(&sha)?;
    let abs = crate::state::resolve_in_root(&root_path, &rel)?;
    crate::state::assert_inside(&root_path, &abs)?;
    let root = root_path.to_string_lossy().into_owned();
    let guard = read_job(&state, &window, &root, &request_id)?;
    if let Some(parent) = &parent {
        valid_sha(parent)?;
    }
    for revision in std::iter::once(&sha).chain(parent.iter()) {
        let size_args = strings(&["cat-file", "-s", &format!("{revision}:{rel}")]);
        match bounded(&root, &size_args, 1024, Some(&guard.job.cancel)) {
            Ok(bytes) => {
                if String::from_utf8_lossy(&bytes)
                    .trim()
                    .parse::<usize>()
                    .unwrap_or(0)
                    > blob_limit
                {
                    return Ok(super::git::GitDiffFull {
                        patch: String::new(),
                        binary: false,
                        truncated: true,
                    });
                }
            }
            Err(error)
                if error
                    .params
                    .get("exitCode")
                    .is_some_and(|code| code == "128")
                    && error.params.get("message").is_some_and(|message| {
                        message.contains("does not exist")
                            || message.contains("exists on disk, but not in")
                    }) => {}
            Err(error) => return Err(error),
        }
    }
    let mut args = strings(&[
        "--literal-pathspecs",
        "show",
        "--format=",
        "--no-show-signature",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        "-U3",
    ]);
    if let Some(parent) = parent {
        valid_sha(&parent)?;
        args = strings(&[
            "--literal-pathspecs",
            "diff",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            "--no-renames",
            "-U3",
            &parent,
        ]);
    }
    args.extend([sha, "--".into(), rel]);
    let bytes = match bounded(&root, &args, preview.bytes, Some(&guard.job.cancel)) {
        Ok(bytes) => bytes,
        Err(error) if error.code == "git.outputLimit" => {
            return Ok(super::git::GitDiffFull {
                patch: String::new(),
                binary: false,
                truncated: true,
            })
        }
        Err(error) => return Err(error),
    };
    let patch = String::from_utf8_lossy(&bytes).into_owned();
    if super::git::preview_too_large(&patch, &preview) {
        return Ok(super::git::GitDiffFull {
            patch: String::new(),
            binary: false,
            truncated: true,
        });
    }
    let binary = patch.lines().any(|line| line.starts_with("Binary files"));
    Ok(super::git::GitDiffFull {
        patch,
        binary,
        truncated: false,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileBlame {
    pub lines: Vec<String>,
    pub ranges: Vec<super::blame::BlameRange>,
    pub truncated: bool,
}
#[tauri::command(async)]
pub fn git_graph_blame(
    state: State<'_, AppState>,
    window: Window,
    root: String,
    request_id: String,
    sha: Option<String>,
    rel: String,
    light: bool,
    staged: Option<bool>,
) -> AppResult<FileBlame> {
    let root_path = state.authorize(&root)?;
    let abs = crate::state::resolve_in_root(&root_path, &rel)?;
    crate::state::assert_inside(&root_path, &abs)?;
    let root = root_path.to_string_lossy().into_owned();
    let guard = read_job(&state, &window, &root, &request_id)?;
    let max = if light { 1500 } else { 3000 };
    let data = if let Some(ref sha) = sha {
        valid_sha(sha)?;
        bounded(
            &root,
            &strings(&["cat-file", "blob", &format!("{sha}:{rel}")]),
            1024 * 1024,
            Some(&guard.job.cancel),
        )?
    } else if staged.unwrap_or(false) {
        bounded(
            &root,
            &strings(&["cat-file", "blob", &format!(":{rel}")]),
            1024 * 1024,
            Some(&guard.job.cancel),
        )?
    } else {
        if std::fs::metadata(&abs)?.len() > 1024 * 1024 {
            return Err(AppError::c("git.outputLimit"));
        }
        std::fs::read(&abs)?
    };
    if data.contains(&0) {
        return Err(AppError::c("git.linesUnsupported"));
    }
    let text = String::from_utf8_lossy(&data);
    let lines: Vec<_> = text.lines().take(max + 1).map(String::from).collect();
    let truncated = lines.len() > max;
    let lines: Vec<_> = lines.into_iter().take(max).collect();
    if lines.is_empty() {
        return Ok(FileBlame {
            lines,
            ranges: vec![],
            truncated,
        });
    }
    if sha.is_none() {
        let has_head =
            super::git::run_text_with_timeout(&root, &["rev-parse", "--verify", "HEAD"])?.0;
        let tracked = super::git::run_text_with_timeout(
            &root,
            &[
                "--literal-pathspecs",
                "ls-files",
                "--error-unmatch",
                "--",
                &rel,
            ],
        )?
        .0;
        if !has_head || !tracked {
            let ranges = vec![super::blame::BlameRange {
                start_line: 1,
                line_count: lines.len() as u32,
                orig_line: 1,
                orig_path: rel,
                sha: "0".repeat(40),
                author: String::new(),
                author_email: String::new(),
                author_time: 0,
                summary: String::new(),
                uncommitted: true,
                previous_sha: None,
                previous_path: None,
            }];
            return Ok(FileBlame {
                lines,
                ranges,
                truncated,
            });
        }
    }
    let mut args = strings(&[
        "--literal-pathspecs",
        "blame",
        "--line-porcelain",
        "-L",
        &format!("1,{}", lines.len()),
    ]);
    if let Some(sha) = sha {
        args.push(sha);
    } else if staged.unwrap_or(false) {
        args.extend(["--contents".into(), "-".into()]);
    }
    args.extend(["--".into(), rel.clone()]);
    let raw = if staged.unwrap_or(false) {
        let mut command = git_cmd(&root);
        command.args(&args);
        run_command(
            &mut command,
            &root,
            &args,
            2 * 1024 * 1024,
            Some(&guard.job.cancel),
            Some(&data),
        )?
    } else {
        bounded(&root, &args, 2 * 1024 * 1024, Some(&guard.job.cancel))?
    };
    let (_, ranges) = super::blame::parse_blame_porcelain(&String::from_utf8_lossy(&raw), &rel);
    Ok(FileBlame {
        lines,
        ranges,
        truncated,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn file_page_lookahead_preserves_offsets_and_isolates_revisions() {
        let input = (0..10).map(|i| format!("M\0file{i}\0")).collect::<String>();
        let done = AtomicBool::new(false);
        let (first, more) = read_file_pages(input.as_bytes(), 0, 2, &done).expect("first");
        assert_eq!(first.len(), 2);
        assert!(more && done.swap(false, Ordering::Relaxed));
        let (mut files, more) = read_file_pages(input.as_bytes(), 2, 2, &done).expect("next");
        assert_eq!(files[0].path, "file2");
        assert_eq!(files.len(), 6);
        assert!(more && done.load(Ordering::Relaxed));
        let args = strings(&["diff-tree", "parent", "commit"]);
        let mut cache = FilePages {
            owner: "window".into(), root: "/repo".into(), args: args.clone(),
            start: 4, files: files.split_off(2), more, created: Instant::now(),
        };
        let hit = cache.page("window", "/repo", &args, 6, 2).expect("hit");
        assert_eq!(hit.files[1].path, "file7");
        assert!(hit.has_more);
        assert!(cache.page("window", "/repo", &args, 7, 2).is_none());
        assert!(cache.page("other", "/repo", &args, 4, 2).is_none());
        assert!(cache.page("window", "/other", &args, 4, 2).is_none());
        assert!(cache.page("window", "/repo", &strings(&["diff-tree", "other", "commit"]), 4, 2).is_none());
        cache.created -= FILE_PAGE_TTL;
        assert!(cache.page("window", "/repo", &args, 4, 2).is_none());
    }

    #[test]
    fn file_page_lookahead_returns_partial_final_pages_and_bounds_long_paths() {
        let done = AtomicBool::new(false);
        let (files, more) = read_file_pages(&b"A\0a\0D\0b\0M\0c\0M\0d\0"[..], 1, 2, &done).expect("tail");
        assert!(!more);
        let cache = FilePages {
            owner: "w".into(), root: "r".into(), args: vec![], start: 3,
            files: files.into_iter().skip(2).collect(), more, created: Instant::now(),
        };
        let last = cache.page("w", "r", &[], 3, 2).expect("last");
        assert_eq!(last.files[0].path, "d");
        assert!(!last.has_more);
        let long = format!("M\0{}\0", "x".repeat(16 * 1024)).repeat(80);
        let (files, more) = read_file_pages(long.as_bytes(), 1, 20, &done).expect("bounded");
        assert!(more && files.len() >= 20 && files.len() < 36);
    }

    #[test]
    fn read_job_cancellation_scopes_by_owner_and_root_or_matches_all() {
        let job = GitReadJob { owner: "window-a".into(), root: "C:/repo".into(), cancel: AtomicBool::new(false) };
        assert!(matches_read_job(&job, Some("window-a"), Some("C:/repo")));
        assert!(!matches_read_job(&job, Some("window-b"), None));
        assert!(!matches_read_job(&job, None, Some("C:/other")));
        assert!(matches_read_job(&job, None, None));
    }

    fn graph_ref(name: &str, kind: &str, head: bool) -> GraphRef {
        GraphRef {
            name: name.into(),
            kind: kind.into(),
            sha: "a".repeat(40),
            head,
            remote_head: false,
            ahead: 0,
            behind: 0,
        }
    }

    #[test]
    fn ref_retention_stays_bounded_and_keeps_priority_and_input_order() {
        let mut buckets: GraphRefBuckets = std::array::from_fn(|_| Vec::new());
        let (mut count, mut bytes, mut order) = (0, 0, 0);
        for index in 0..12_000 {
            retain_graph_ref(
                &mut buckets,
                &mut count,
                &mut bytes,
                &mut order,
                graph_ref(&format!("tag-{index}"), "tag", false),
                3,
                1024 * 1024,
            );
        }
        retain_graph_ref(&mut buckets, &mut count, &mut bytes, &mut order, graph_ref("local", "local", false), 3, 1024 * 1024);
        retain_graph_ref(&mut buckets, &mut count, &mut bytes, &mut order, graph_ref("main", "local", true), 3, 1024 * 1024);

        let refs = ordered_graph_refs(buckets);
        assert_eq!(refs.iter().map(|reference| reference.name.as_str()).collect::<Vec<_>>(), ["tag-0", "local", "main"]);
        assert_eq!(count, 3);
        assert_eq!(bytes, refs.iter().map(|reference| reference.name.len() + reference.sha.len() + 80).sum::<usize>());
        assert!(bytes <= 1024 * 1024);
    }
    #[test]
    fn parses_ahead_and_behind_counts_from_git_tracking_status() {
        assert_eq!(tracking_counts("[ahead 3]"), (3, 0));
        assert_eq!(tracking_counts("[behind 7]"), (0, 7));
        assert_eq!(tracking_counts("[ahead 2, behind 4]"), (2, 4));
        assert_eq!(tracking_counts("[gone]"), (0, 0));
        assert_eq!(tracking_counts(""), (0, 0));
    }
    #[test]
    fn records_bound_large_messages_and_continue_after_them() {
        let mut input = std::io::Cursor::new(b"abcdefgh\x1exy\x1e".to_vec());
        assert_eq!(record(&mut input, 0x1e, 3).unwrap(), Some(b"abc".to_vec()));
        assert_eq!(record(&mut input, 0x1e, 3).unwrap(), Some(b"xy".to_vec()));
        assert_eq!(record(&mut input, 0x1e, 3).unwrap(), None);
    }
    #[test]
    fn revisions_never_accept_options_or_path_expressions() {
        assert!(valid_sha(&"a".repeat(40)).is_ok());
        assert!(valid_sha(&"b".repeat(64)).is_ok());
        for value in ["HEAD", "-c", "../config", "HEAD:secret", "abcd"] {
            assert!(valid_sha(value).is_err());
        }
    }
    fn query(scope: &str) -> GraphQuery {
        GraphQuery {
            scope: scope.into(),
            branch: None,
            total: None,
            remote: false,
            related_remotes: false,
            tags: None,
            remote_tags: None,
            ascending: false,
            search: String::new(),
            offset: 0,
            limit: 2,
            snapshot: None,
            light: true,
            include_layout_seed: false,
            locate: None,
            include_locate_target: false,
            to_end: false,
        }
    }
    #[test]
    fn history_scopes_pages_search_and_reverse_use_real_git() {
        let repo = super::super::git_test_repo::TestRepo::new();
        repo.write("a", "one");
        let first = repo.commit("first");
        repo.git(&["branch", "feature"]);
        repo.write("a", "two");
        repo.commit("second");
        repo.write("a", "three");
        let last = repo.commit("third with control \u{1e} text");
        repo.git(&["tag", "release-one", &first]);
        let job = Arc::new(GitReadJob {
            owner: "test".into(),
            root: repo.path().into(),
            cancel: AtomicBool::new(false),
        });
        let page = read_graph_page(repo.path(), query("local"), &job).unwrap();
        assert_eq!(page.commits[0].sha, last);
        assert_eq!(page.commits.len(), 2);
        assert!(page.has_more);
        assert!(page.branches.contains(&"feature".into()));
        let mut single = query("branch");
        single.branch = Some("feature".into());
        assert_eq!(
            read_graph_page(repo.path(), single, &job).unwrap().commits[0].sha,
            first
        );
        let mut ascending = query("local");
        ascending.ascending = true;
        let page = read_graph_page(repo.path(), ascending, &job).unwrap();
        assert_eq!(page.commits[0].sha, first);
        assert!(page.has_more);
        let mut next = query("local");
        next.ascending = true;
        next.offset = 2;
        next.snapshot = Some(page.snapshot);
        next.total = page.total;
        let page = read_graph_page(repo.path(), next, &job).unwrap();
        assert_eq!(page.commits[0].sha, last);
        assert!(page.refs.iter().all(|reference| reference.sha == last));
        assert!(page.branches.is_empty());
        assert!(!page.has_more);
        let mut search = query("all");
        search.search = "release-one".into();
        assert_eq!(
            read_graph_page(repo.path(), search, &job).unwrap().commits[0].sha,
            first
        );
        let tree = repo.git(&["rev-parse", "HEAD^{tree}"]).trim().to_owned();
        let tagged_commit = repo.git(&["commit-tree", &tree, "-m", "tag-only commit"]).trim().to_owned();
        repo.git(&["tag", "orphan-release", &tagged_commit]);
        let mut tag_jump = query("current");
        tag_jump.search = tagged_commit.clone();
        let page = read_graph_page(repo.path(), tag_jump, &job).unwrap();
        assert_eq!(page.commits[0].sha, tagged_commit);
        assert!(page.refs.iter().any(|reference| reference.name == "orphan-release"));
    }
    #[test]
    fn end_pages_locate_the_last_result_in_both_sort_orders() {
        let repo = super::super::git_test_repo::TestRepo::new();
        let mut commits = Vec::new();
        for index in 0..5 {
            repo.write("a", &index.to_string());
            commits.push(repo.commit(&format!("commit {index}")));
        }
        let job = Arc::new(GitReadJob {
            owner: "test".into(),
            root: repo.path().into(),
            cancel: AtomicBool::new(false),
        });

        for ascending in [false, true] {
            let mut end = query("local");
            end.ascending = ascending;
            end.to_end = true;
            end.include_layout_seed = true;
            let page = read_graph_page(repo.path(), end, &job).unwrap();
            assert_eq!(page.offset, 4);
            assert_eq!(page.commits.len(), 1);
            // Newest-first ends on the oldest commit; oldest-first ends on the newest.
            let expected = if ascending { &commits[4] } else { &commits[0] };
            assert_eq!(page.commits[0].sha, *expected);
            assert_eq!(page.total, Some(5));
            assert!(!page.has_more);
        }
    }
    #[test]
    fn scoped_locates_do_not_expand_filters_but_explicit_all_jumps_can_add_a_target() {
        let repo = super::super::git_test_repo::TestRepo::new();
        repo.write("base", "shared");
        repo.commit("shared base");
        repo.git(&["branch", "other"]);
        repo.write("main", "current branch");
        let current_head = repo.commit("current head");
        repo.git(&["checkout", "other"]);
        repo.write("other", "other branch");
        let other_tip = repo.commit("other branch tip");
        repo.git(&["checkout", "main"]);
        let tree = repo.git(&["rev-parse", "HEAD^{tree}"]).trim().to_owned();
        let unreferenced = repo
            .git(&["commit-tree", &tree, "-m", "unreferenced target"])
            .trim()
            .to_owned();
        let job = Arc::new(GitReadJob {
            owner: "test".into(),
            root: repo.path().into(),
            cancel: AtomicBool::new(false),
        });

        let mut current = query("current");
        current.locate = Some(other_tip.clone());
        current.include_locate_target = true;
        let page = read_graph_page(repo.path(), current, &job).unwrap();
        assert!(page.commits.iter().any(|commit| commit.sha == current_head));
        assert!(!page.commits.iter().any(|commit| commit.sha == other_tip));

        let mut filtered_all = query("all");
        filtered_all.locate = Some(unreferenced.clone());
        let page = read_graph_page(repo.path(), filtered_all, &job).unwrap();
        assert!(!page.commits.iter().any(|commit| commit.sha == unreferenced));

        let mut explicit_jump = query("all");
        explicit_jump.locate = Some(unreferenced.clone());
        explicit_jump.include_locate_target = true;
        let page = read_graph_page(repo.path(), explicit_jump, &job).unwrap();
        assert!(page.commits.iter().any(|commit| commit.sha == unreferenced));
    }
    #[test]
    fn graph_pages_include_lane_seeds_for_located_and_oldest_first_windows() {
        let repo = super::super::git_test_repo::TestRepo::new();
        for index in 0..5 {
            repo.write("a", &index.to_string());
            repo.commit(&format!("commit {index}"));
        }
        let ordered: Vec<String> = repo
            .git(&["log", "--date-order", "--format=%H", "--all"])
            .lines()
            .map(str::to_owned)
            .collect();
        let job = Arc::new(GitReadJob {
            owner: "test".into(),
            root: repo.path().into(),
            cancel: AtomicBool::new(false),
        });

        let mut middle = query("local");
        middle.offset = 2;
        middle.include_layout_seed = true;
        let page = read_graph_page(repo.path(), middle, &job).unwrap();
        assert_eq!(page.offset, 2);
        assert_eq!(page.commits[0].sha, ordered[2]);
        assert_eq!(
            page.layout_seed
                .unwrap()
                .into_iter()
                .map(|commit| commit.sha)
                .collect::<Vec<_>>(),
            ordered[..2]
        );

        let mut oldest = query("local");
        oldest.ascending = true;
        oldest.include_layout_seed = true;
        let page = read_graph_page(repo.path(), oldest, &job).unwrap();
        assert_eq!(page.commits[0].sha, ordered[4]);
        assert_eq!(
            page.layout_seed
                .unwrap()
                .into_iter()
                .map(|commit| commit.sha)
                .collect::<Vec<_>>(),
            ordered[..3]
        );

        let mut located = query("local");
        located.locate = Some(ordered[2].clone());
        located.include_layout_seed = true;
        let page = read_graph_page(repo.path(), located, &job).unwrap();
        assert_eq!(page.offset, 2);
        assert!(page.commits.iter().any(|commit| commit.sha == ordered[2]));
        assert_eq!(page.baseline.as_deref(), Some(ordered[0].as_str()));
    }
    #[test]
    fn oversized_layout_seed_streams_compact_lane_state_without_a_generic_stub() {
        let repo = super::super::git_test_repo::TestRepo::new();
        for index in 0..5 {
            repo.write("a", &index.to_string());
            repo.commit(&format!("commit {index}"));
        }
        let ordered: Vec<String> = repo
            .git(&["log", "--date-order", "--format=%H", "--branches"])
            .lines()
            .map(str::to_owned)
            .collect();
        let job = Arc::new(GitReadJob {
            owner: "test".into(),
            root: repo.path().into(),
            cancel: AtomicBool::new(false),
        });
        let args = strings(&[
            "log",
            "--date-order",
            "--no-show-signature",
            "--format=%H%x00%P%x00%an%x00%ae%x00%ct%x00%s%x00",
            "--branches",
            "--",
        ]);
        let lanes = read_graph_layout_seed_lanes(
            repo.path(),
            &args,
            &query("local"),
            &[],
            &job,
            None,
            2,
            &ordered[0],
        )
        .unwrap()
        .unwrap();

        assert_eq!(
            lanes
                .iter()
                .map(|lane| (lane.sha.as_str(), lane.color_lane))
                .collect::<Vec<_>>(),
            vec![(ordered[2].as_str(), 0)]
        );
    }
    #[test]
    fn excessive_remote_refs_do_not_prevent_local_branch_filtering() {
        let repo = super::super::git_test_repo::TestRepo::new();
        repo.write("a", "one");
        let sha = repo.commit("base");
        let input = (0..2100)
            .map(|index| format!("update refs/remotes/origin/branch-{index} {sha}\n"))
            .collect::<String>();
        let args = strings(&["update-ref", "--stdin"]);
        let mut command = git_cmd(repo.path());
        command.args(&args);
        run_command(
            &mut command,
            repo.path(),
            &args,
            1024,
            None,
            Some(input.as_bytes()),
        )
        .unwrap();
        let job = Arc::new(GitReadJob {
            owner: "test".into(),
            root: repo.path().into(),
            cancel: AtomicBool::new(false),
        });
        let page = read_graph_page(repo.path(), query("local"), &job).unwrap();
        assert_eq!(page.branches, vec!["main"]);
        assert_eq!(page.commits.len(), 1);
        assert!(page.refs.len() <= profile(true).refs);
    }
    #[test]
    fn page_decorations_find_recent_tags_beyond_the_global_ref_limit() {
        let repo = super::super::git_test_repo::TestRepo::new();
        repo.write("a", "one");
        let first = repo.commit("base");
        repo.write("a", "two");
        let latest = repo.commit("latest");
        let input = (0..2100)
            .map(|index| format!("update refs/tags/old-{index:04} {first}\n"))
            .chain(std::iter::once(format!(
                "update refs/tags/z-recent {latest}\n"
            )))
            .collect::<String>();
        let args = strings(&["update-ref", "--stdin"]);
        let mut command = git_cmd(repo.path());
        command.args(&args);
        run_command(
            &mut command,
            repo.path(),
            &args,
            1024,
            None,
            Some(input.as_bytes()),
        )
        .unwrap();
        let job = Arc::new(GitReadJob {
            owner: "test".into(),
            root: repo.path().into(),
            cancel: AtomicBool::new(false),
        });
        let mut request = query("all");
        request.limit = 1;
        let page = read_graph_page(repo.path(), request, &job).unwrap();
        assert!(page
            .refs
            .iter()
            .any(|reference| reference.name == "z-recent" && reference.sha == latest));
        let mut request = query("all");
        request.search = "z-recent".into();
        assert_eq!(
            read_graph_page(repo.path(), request, &job).unwrap().commits[0].sha,
            latest
        );
    }
    #[test]
    fn cancellation_and_process_helpers_are_reaped() {
        let cancel = AtomicBool::new(true);
        let args = strings(&["--version"]);
        assert_eq!(
            bounded(".", &args, 1024, Some(&cancel)).unwrap_err().code,
            "git.readCancelled"
        );
        #[cfg(unix)]
        {
            let mut command = crate::proc::command("sh");
            command.args(["-c", "sleep 30 & wait"]);
            let start = Instant::now();
            assert_eq!(
                run_command_timeout(&mut command, "", &strings(&[]), 1024, None, None, 1)
                    .unwrap_err()
                    .code,
                "git.readTimeout"
            );
            assert!(start.elapsed() < Duration::from_secs(3));
        }
    }
}
