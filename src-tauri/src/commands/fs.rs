use std::collections::{HashSet, VecDeque};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::error::{AppError, AppResult};
use crate::paths;
use crate::proc;
use crate::state::{assert_inside, resolve_in_root, AppState, RootRelease};

/// Max bytes per file read (larger files are rejected to protect memory)
const MAX_READ_BYTES: u64 = 20 * 1024 * 1024;
/// Image preview cap: images go whole into the webview, hungrier than text
const MAX_IMAGE_BYTES: u64 = 32 * 1024 * 1024;
/// Image extensions previewed directly (SVG is text, so it stays in the text editor)
const IMAGE_EXTS: [&str; 9] = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif", "jfif"];
/// Max entries per directory page
const MAX_PAGE: usize = 500;
/// Max entries scanned per directory, so pathological dirs (100k entries) cannot stall it
const MAX_DIR_SCAN: usize = 20_000;
/// Cap for the quick-open file index (large repos still need deep files; 50k entries is a few MB)
const MAX_INDEX_FILES: usize = 50_000;
/// Max directory depth for the index walk
const MAX_INDEX_DEPTH: usize = 24;

/// Heavy directories skipped during the walk
const SKIP_DIRS: [&str; 14] = [
    "node_modules",
    ".git",
    "target",
    "dist",
    "build",
    ".next",
    ".nuxt",
    ".venv",
    "venv",
    "__pycache__",
    ".turbo",
    ".cache",
    ".idea",
    "Pods",
];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceInfo {
    pub root: String,
    pub name: String,
    pub is_git_repo: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirEntryInfo {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub size: u64,
    pub mtime: i64,
    /// Whether it matches .gitignore (the frontend greys it out)
    pub ignored: bool,
    /// Whether it is hidden. On Windows this is an attribute bit (not a `.` prefix), so the
    /// backend must compute it, otherwise "hide hidden files" is a no-op there.
    pub hidden: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirPage {
    pub entries: Vec<DirEntryInfo>,
    pub total: usize,
    pub has_more: bool,
    pub truncated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FilePayload {
    pub content: String,
    pub size: u64,
    pub mtime: i64,
    /// Treated as binary when a NUL byte is found
    pub binary: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedFile {
    pub size: u64,
    pub mtime: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileIndex {
    pub files: Vec<String>,
    /// Hit the cap, so the index is incomplete
    pub truncated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PathInfo {
    pub is_dir: bool,
    pub is_file: bool,
    pub name: String,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AgentPathAction {
    File,
    OpenedDirectory,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StartTarget {
    pub roots: Vec<String>,
    /// Canonical file, optionally followed by NUL-separated line and column.
    pub file: Option<String>,
}

/// Metadata only: checking for external edits does not need the content
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileStat {
    pub size: u64,
    pub mtime: i64,
}

/// One file the user picked outside a workspace. `path` is normalized (canonical parent + name)
/// and registered for this window, so later read/write/stat calls can use it as `root` with an
/// empty `rel`.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalFileInfo {
    pub path: String,
    pub size: u64,
    pub mtime: i64,
    pub exists: bool,
}

fn mtime_of(meta: Option<&fs::Metadata>) -> i64 {
    meta.and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn join_rel(rel: &str, name: &str) -> String {
    if rel.is_empty() {
        name.to_string()
    } else {
        format!("{rel}/{name}")
    }
}

fn dir_entry_info(rel: &str, entry: fs::DirEntry) -> Option<DirEntryInfo> {
    let name = entry.file_name().to_string_lossy().to_string();
    if name == ".DS_Store" {
        return None;
    }
    // DirEntry::metadata does not follow symlinks, so linked directories remain leaf entries and
    // directory cycles cannot be expanded from the tree.
    let md = entry.metadata().ok();
    let is_symlink = md
        .as_ref()
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false);
    let is_dir = md.as_ref().map(|m| m.is_dir()).unwrap_or(false);
    let hidden = md
        .as_ref()
        .map(|m| paths::is_hidden(&name, m))
        .unwrap_or(false);
    Some(DirEntryInfo {
        path: join_rel(rel, &name),
        name,
        is_dir,
        is_symlink,
        size: md.as_ref().map(|m| m.len()).unwrap_or(0),
        mtime: mtime_of(md.as_ref()),
        ignored: false,
        hidden,
    })
}

/// Metadata for commands that read file contents. Keep the workspace containment check first so
/// an escaping symlink still reports `path.outsideWorkspace`, then reject a symlink at the final
/// path component. Reads never follow links on the user's behalf.
fn readable_metadata(root: &Path, path: &Path) -> AppResult<fs::Metadata> {
    assert_inside(root, path)?;
    let meta = fs::symlink_metadata(path).map_err(|e| AppError::io(path, e))?;
    if meta.file_type().is_symlink() {
        return Err(AppError::c("fs.symlinkUnsupported"));
    }
    Ok(meta)
}

fn human_size(bytes: u64) -> String {
    const MB: f64 = 1024.0 * 1024.0;
    if bytes as f64 >= MB {
        format!("{:.1} MB", bytes as f64 / MB)
    } else {
        format!("{:.0} KB", bytes as f64 / 1024.0)
    }
}

pub(super) fn looks_like_repo(root: &Path) -> bool {
    let mut probe = Some(root);
    let mut depth = 0;
    while let Some(dir) = probe {
        if dir.join(".git").exists() {
            return true;
        }
        probe = dir.parent();
        depth += 1;
        if depth > 8 {
            break;
        }
    }
    false
}

/// Batch-check which entries are .gitignore'd, reusing system git (`check-ignore --no-index`):
/// one subprocess per directory with VSCode semantics instead of a hand-rolled matcher.
fn ignored_set(root: &Path, rels: &[String]) -> HashSet<String> {
    use std::process::Stdio;

    if rels.is_empty() || !looks_like_repo(root) {
        return HashSet::new();
    }

    let mut child = match proc::command("git")
        .arg("-C")
        .arg(root)
        .args(["check-ignore", "--stdin", "-z", "--no-index"])
        .env("GIT_OPTIONAL_LOCKS", "0")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    {
        Ok(child) => child,
        Err(_) => return HashSet::new(),
    };

    if let Some(mut stdin) = child.stdin.take() {
        for rel in rels {
            let _ = stdin.write_all(rel.as_bytes());
            let _ = stdin.write_all(&[0]);
        }
    }

    let out = match child.wait_with_output() {
        Ok(out) => out,
        Err(_) => return HashSet::new(),
    };

    out.stdout
        .split(|b| *b == 0)
        .filter(|s| !s.is_empty())
        .map(|s| String::from_utf8_lossy(s).to_string())
        .collect()
}

#[tauri::command(async)]
pub fn open_folder(
    app: AppHandle,
    window: tauri::Window,
    state: State<'_, AppState>,
    path: String,
) -> AppResult<WorkspaceInfo> {
    // One project per window: if another window already has (or is opening) this dir, switch to
    // it instead of opening a second copy. The frontend claims first; this is the last guard.
    if let Some(owner) = state.owner_window_of(Path::new(&path)) {
        if owner != window.label() {
            crate::focus_window(&app, &owner);
            return Err(AppError::c("workspace.openInOtherWindow"));
        }
    }
    let (canon, count, newly) = state.register_root(window.label(), Path::new(&path))?;
    // Pending claim becomes real: the project now has a real grant, no placeholder needed
    state.release_pending(window.label(), &canon);
    // The first window holding the directory starts the watcher; shared windows keep one
    if newly && count == 1 {
        if let Some(handle) = crate::watcher::start(app, canon.clone()) {
            state.watchers.lock().insert(canon.clone(), handle);
        }
    }
    let name = canon
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| canon.to_string_lossy().to_string());
    // Windows are told apart by title; macOS hiddenTitle does not affect Mission Control or the menu
    let _ = window.set_title(&format!("{name} — Tide"));
    if state.mcp.active() { crate::mcp::changed(window.app_handle()); }
    Ok(WorkspaceInfo {
        is_git_repo: looks_like_repo(&canon),
        root: canon.to_string_lossy().to_string(),
        name,
    })
}

#[tauri::command(async)]
pub fn close_folder(window: tauri::Window, state: State<'_, AppState>, root: String) {
    // Last reference released: stop the watcher.
    // No canonicalize here: the watchers key is the path registered by open_folder
    if state.unregister_root(window.label(), &root) == RootRelease::Last {
        if let Some(handle) = state.watchers.lock().remove(&PathBuf::from(&root)) {
            handle.stop();
        }
    }
    crate::dev_tools::close(Some(window.label()), Some(&root));
    if state.mcp.active() { crate::mcp::changed(window.app_handle()); }
    // Reset the title once every project is closed, so it cannot show a closed project's name
    if !state.window_has_roots(window.label()) {
        let _ = window.set_title("Tide");
    }
}

const DIR_CACHE_BYTES: usize = 8 * 1024 * 1024;
const DIR_CACHE_TTL: Duration = Duration::from_secs(5);

struct Listing {
    root: PathBuf,
    rel: String,
    modified: Option<SystemTime>,
    started: Instant,
    entries: Vec<DirEntryInfo>,
    truncated: bool,
    bytes: usize,
}

#[derive(Default)]
pub(crate) struct DirectoryPages {
    epoch: u64,
    listings: VecDeque<Arc<Listing>>,
}

impl DirectoryPages {
    pub(crate) fn invalidate(&mut self, root: &Path) {
        self.epoch = self.epoch.wrapping_add(1);
        self.listings.retain(|item| item.root != root);
    }
}

// Page zero always rescans. Keep filesystem and Git I/O outside the shared lock.
fn directory_listing(
    cache: &parking_lot::Mutex<DirectoryPages>,
    root: &Path,
    dir: &Path,
    rel: &str,
    modified: Option<SystemTime>,
    offset: usize,
    take: usize,
) -> AppResult<Arc<Listing>> {
    let epoch = {
        let mut pages = cache.lock();
        pages.listings.retain(|item| item.started.elapsed() < DIR_CACHE_TTL);
        let existing = pages.listings.iter()
            .position(|item| item.root == root && item.rel == rel)
            .and_then(|i| pages.listings.remove(i));
        if let Some(item) = existing.filter(|item| offset > 0 && modified.is_some() && item.modified == modified) {
            if offset.saturating_add(take) < item.entries.len() {
                pages.listings.push_back(item.clone());
            }
            return Ok(item);
        }
        pages.epoch
    };
    let started = Instant::now();
    let mut dirs: Vec<DirEntryInfo> = Vec::new();
    let mut files: Vec<DirEntryInfo> = Vec::new();
    let mut scanned = 0usize;
    let mut truncated = false;

    for entry in fs::read_dir(dir).map_err(|e| AppError::io(dir, e))? {
        let entry = match entry {
            Ok(e) => e,
            Err(_) => continue,
        };
        scanned += 1;
        if scanned > MAX_DIR_SCAN {
            truncated = true;
            break;
        }
        let Some(item) = dir_entry_info(rel, entry) else {
            continue;
        };
        if item.is_dir {
            dirs.push(item);
        } else {
            files.push(item);
        }
    }

    // Directories first, then case-insensitive lexicographic order (sorted here, free for the frontend)
    dirs.sort_by_cached_key(|a| a.name.to_lowercase());
    files.sort_by_cached_key(|a| a.name.to_lowercase());
    dirs.extend(files);
    let bytes = dirs.capacity() * std::mem::size_of::<DirEntryInfo>()
        + dirs.iter().map(|entry| entry.name.capacity() + entry.path.capacity()).sum::<usize>()
        + root.as_os_str().len() + rel.len();
    let listing = Arc::new(Listing {
        root: root.to_owned(), rel: rel.to_owned(), modified, started,
        entries: dirs, truncated, bytes,
    });
    if modified.is_some() && offset.saturating_add(take) < listing.entries.len()
        && bytes <= DIR_CACHE_BYTES && started.elapsed() < DIR_CACHE_TTL
    {
        let mut pages = cache.lock();
        if pages.epoch == epoch {
            pages.listings.retain(|item| item.root != root || item.rel != rel);
            while pages.listings.len() >= 8 ||
                pages.listings.iter().map(|item| item.bytes).sum::<usize>() + bytes > DIR_CACHE_BYTES
            {
                pages.listings.pop_front();
            }
            pages.listings.push_back(listing.clone());
        }
    }
    Ok(listing)
}

#[tauri::command(async)]
pub fn read_dir(
    state: State<'_, AppState>,
    root: String,
    rel: String,
    offset: usize,
    limit: usize,
) -> AppResult<DirPage> {
    let root_path = state.authorize(&root)?;
    let dir = resolve_in_root(&root_path, &rel)?;
    assert_inside(&root_path, &dir)?;

    let meta = fs::metadata(&dir).map_err(|e| AppError::io(&dir, e))?;
    if !meta.is_dir() {
        return Err(AppError::p("fs.notADirectory", [("path", dir.display().to_string())]));
    }

    let take = limit.clamp(1, MAX_PAGE);
    let listing = directory_listing(
        &state.dir_pages, &root_path, &dir, &rel, meta.modified().ok(), offset, take,
    )?;
    let total = listing.entries.len();
    let truncated = listing.truncated;
    let start = offset.min(total);
    let end = (start + take).min(total);
    let mut page = listing.entries[start..end].to_vec();
    let has_more = end < total;

    // Only gitignore-check the current page, so thousands of entries cost nothing
    if !page.is_empty() {
        let paths: Vec<String> = page.iter().map(|e| e.path.clone()).collect();
        let ignored = ignored_set(&root_path, &paths);
        if !ignored.is_empty() {
            for item in page.iter_mut() {
                item.ignored = ignored.contains(&item.path);
            }
        }
    }

    Ok(DirPage {
        entries: page,
        total,
        has_more,
        truncated,
    })
}

/// Collapse single-child folder chains: starting at `rel`, keep descending while a directory holds
/// exactly one visible entry and that entry is a directory. Returns the deepest rel of the chain
/// (the start dir itself when it already branches).
///
/// Done in one IPC round-trip on purpose: probing level by level from the frontend would run a
/// `git check-ignore` subprocess per level through `read_dir`, which this only needs names for.
#[tauri::command(async)]
pub fn resolve_dir_chain(
    state: State<'_, AppState>,
    root: String,
    rel: String,
    show_hidden: bool,
    max_depth: usize,
) -> AppResult<String> {
    let root_path = state.authorize(&root)?;
    let mut current = resolve_in_root(&root_path, &rel)?;
    assert_inside(&root_path, &current)?;
    let mut deepest = rel;

    // Depth cap: a pathological chain (10k nested dirs) must not stall the tree
    let mut depth = 0;
    while depth < max_depth {
        depth += 1;
        let entries = match fs::read_dir(&current) {
            Ok(entries) => entries,
            Err(_) => break,
        };

        let mut only: Option<(String, bool)> = None;
        let mut count = 0usize;
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            // Must mirror exactly what the tree lists, .DS_Store aside: hidden means a dot prefix, since a
            // Windows attribute-hidden file is still drawn (merging a folder while hiding one of its entries
            // would make that entry unreachable)
            if name == ".DS_Store" {
                continue;
            }
            if !show_hidden && name.starts_with('.') {
                continue;
            }
            // DirEntry::metadata does not follow symlinks, so a linked dir is not a descent target
            let md = match entry.metadata() {
                Ok(md) => md,
                Err(_) => continue,
            };
            count += 1;
            if count > 1 {
                break;
            }
            only = Some((name, md.is_dir()));
        }

        // Exactly one visible entry and it is a folder: descend one level
        let Some((name, is_dir)) = only else { break };
        if count != 1 || !is_dir {
            break;
        }
        let next = join_rel(&deepest, &name);
        let path = match resolve_in_root(&root_path, &next) {
            Ok(path) => path,
            Err(_) => break,
        };
        if assert_inside(&root_path, &path).is_err() {
            break;
        }
        current = path;
        deepest = next;
    }

    Ok(deepest)
}

/// Grant one external file selected by the native dialog. Unlike `open_folder`, the parent
/// directory is not added to the workspace table: every later command still has to name this
/// exact path, so opening `~/notes.md` cannot turn `~` into a readable project root.
#[tauri::command(async)]
pub fn grant_file(
    window: tauri::Window,
    state: State<'_, AppState>,
    path: String,
) -> AppResult<ExternalFileInfo> {
    let target = state.register_file(window.label(), Path::new(&path))?;
    let meta = fs::symlink_metadata(&target).ok().filter(|meta| meta.file_type().is_file());
    Ok(ExternalFileInfo {
        exists: meta.is_some(),
        size: meta.as_ref().map(|m| m.len()).unwrap_or(0),
        mtime: mtime_of(meta.as_ref()),
        path: target.to_string_lossy().to_string(),
    })
}

/// Lightweight stat: compare mtime / size first and skip reading when unchanged
#[tauri::command(async)]
pub fn stat_file(state: State<'_, AppState>, root: String, rel: String) -> AppResult<FileStat> {
    let root_path = state.authorize(&root)?;
    let path = resolve_in_root(&root_path, &rel)?;
    let meta = readable_metadata(&root_path, &path)?;
    Ok(FileStat {
        size: meta.len(),
        mtime: mtime_of(Some(&meta)),
    })
}

const PAGE: u64 = 64 * 1024;

fn text_page(root: &Path, rel: &str, offset: Option<u64>) -> AppResult<(u64, u64, String)> {
    use std::io::{Read, Seek, SeekFrom};
    let path = resolve_in_root(root, rel)?;
    let meta = readable_metadata(root, &path)?;
    if !meta.is_file() {
        return Err(AppError::p("fs.folderAsText", [("path", path.display().to_string())]));
    }
    let size = meta.len();
    let start = offset.unwrap_or_else(|| size.saturating_sub(PAGE)).min(size);
    // Include adjacent bytes so a UTF-8 scalar split across pages belongs to its starting page.
    let mut file = fs::File::open(&path).map_err(|e| AppError::io(&path, e))?;
    file.seek(SeekFrom::Start(start)).map_err(|e| AppError::io(&path, e))?;
    let mut bytes = Vec::new();
    file.take((size - start).min(PAGE + 3)).read_to_end(&mut bytes)
        .map_err(|e| AppError::io(&path, e))?;
    let mut end = bytes.len().min(PAGE as usize);
    while bytes.get(end).is_some_and(|b| *b & 0xc0 == 0x80) {
        end += 1;
    }
    let begin = bytes[..end].iter().position(|b| *b & 0xc0 != 0x80).unwrap_or(end);
    Ok((start, size, String::from_utf8_lossy(&bytes[begin..end]).into_owned()))
}

#[tauri::command(async)]
pub fn read_text_page(
    window: tauri::Window,
    state: State<'_, AppState>,
    root: String,
    rel: String,
    offset: Option<u64>,
) -> AppResult<(u64, u64, String)> {
    text_page(&state.authorize_window(window.label(), &root)?, &rel, offset)
}

#[tauri::command(async)]
pub fn read_text_file(state: State<'_, AppState>, root: String, rel: String) -> AppResult<FilePayload> {
    let root_path = state.authorize(&root)?;
    let path = resolve_in_root(&root_path, &rel)?;
    let meta = readable_metadata(&root_path, &path)?;
    if meta.is_dir() {
        return Err(AppError::p("fs.folderAsText", [("path", path.display().to_string())]));
    }
    if meta.len() > MAX_READ_BYTES {
        return Err(AppError::p(
            "fs.tooLarge",
            [("size", human_size(meta.len())), ("limit", "20MB".to_string())],
        ));
    }

    use std::io::Read;
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    fs::File::open(&path)
        .and_then(|file| file.take(MAX_READ_BYTES + 1).read_to_end(&mut bytes))
        .map_err(|e| AppError::io(&path, e))?;
    if bytes.len() as u64 > MAX_READ_BYTES {
        return Err(AppError::p(
            "fs.tooLarge",
            [("size", human_size(bytes.len() as u64)), ("limit", "20MB".to_string())],
        ));
    }
    let binary = bytes.iter().take(8192).any(|b| *b == 0);
    let content = if binary {
        String::new()
    } else {
        // Prefer the zero-copy UTF-8 path; only fall back to lossy conversion on invalid encoding
        let mut text = match String::from_utf8(bytes) {
            Ok(text) => text,
            Err(err) => String::from_utf8_lossy(err.as_bytes()).into_owned(),
        };
        if text.starts_with('\u{feff}') {
            text.replace_range(0..'\u{feff}'.len_utf8(), "");
        }
        text
    };

    Ok(FilePayload {
        content,
        size: meta.len(),
        mtime: mtime_of(Some(&meta)),
        binary,
    })
}

#[tauri::command(async)]
pub fn read_audio_file(
    state: State<'_, AppState>,
    root: String,
    rel: String,
) -> AppResult<tauri::ipc::Response> {
    let root_path = state.authorize(&root)?;
    read_audio_in_root(&root_path, &rel).map(tauri::ipc::Response::new)
}

fn read_audio_in_root(root: &Path, rel: &str) -> AppResult<Vec<u8>> {
    use std::io::Read;

    let path = resolve_in_root(root, rel)?;
    let meta = readable_metadata(root, &path)?;
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase();
    if !meta.is_file()
        || !matches!(
            ext.as_str(),
            "wav" | "mp3" | "m4a" | "aac" | "ogg" | "opus" | "flac" | "weba"
        )
    {
        return Err(AppError::c("fs.audioUnsupported"));
    }
    let too_large = |size| AppError::p(
        "fs.tooLarge",
        [("size", human_size(size)), ("limit", human_size(MAX_READ_BYTES))],
    );
    if meta.len() > MAX_READ_BYTES {
        return Err(too_large(meta.len()));
    }
    // A file can grow between stat and read. Bound the actual transfer as well.
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    fs::File::open(&path)
        .and_then(|file| file.take(MAX_READ_BYTES + 1).read_to_end(&mut bytes))
        .map_err(|e| AppError::io(&path, e))?;
    if bytes.len() as u64 > MAX_READ_BYTES {
        return Err(too_large(bytes.len() as u64));
    }
    Ok(bytes)
}

/// Raw image bytes for the frontend preview. Uses binary IPC (`tauri::ipc::Response`), not base64,
/// saving a third of the payload; the frontend picks the mime by extension and shows a blob URL.
#[tauri::command(async)]
pub fn read_image_file(
    window: tauri::Window,
    state: State<'_, AppState>,
    root: String,
    rel: String,
) -> AppResult<tauri::ipc::Response> {
    let root_path = state.authorize_window(window.label(), &root)?;
    read_image_in_root(&root_path, &rel).map(tauri::ipc::Response::new)
}

fn read_image_in_root(root: &Path, rel: &str) -> AppResult<Vec<u8>> {
    use std::io::Read;

    let path = resolve_in_root(root, rel)?;
    let meta = readable_metadata(root, &path)?;

    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    if !IMAGE_EXTS.contains(&ext.as_str()) {
        return Err(AppError::p("fs.unsupportedImage", [("ext", ext.clone())]));
    }

    if !meta.is_file() {
        return Err(AppError::p("fs.folderAsImage", [("path", path.display().to_string())]));
    }
    let too_large = |size| AppError::p(
        "fs.imageTooLarge",
        [("size", human_size(size)), ("limit", "32MB".to_string())],
    );
    if meta.len() > MAX_IMAGE_BYTES {
        return Err(too_large(meta.len()));
    }
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    fs::File::open(&path)
        .and_then(|file| file.take(MAX_IMAGE_BYTES + 1).read_to_end(&mut bytes))
        .map_err(|e| AppError::io(&path, e))?;
    if bytes.len() as u64 > MAX_IMAGE_BYTES {
        return Err(too_large(bytes.len() as u64));
    }
    Ok(bytes)
}

#[tauri::command(async)]
pub fn write_text_file(
    app: AppHandle,
    state: State<'_, AppState>,
    root: String,
    rel: String,
    content: String,
    auto: Option<bool>,
) -> AppResult<SavedFile> {
    let root_path = state.authorize(&root)?;
    let path = resolve_in_root(&root_path, &rel)?;
    // External files are authorized as one exact path: `root == path` and the grant already
    // rejected symlinks/directories. Directory roots still go through containment.
    if path != root_path {
        assert_inside(&root_path, &path)?;
    }

    if path.exists() && fs::metadata(&path).map(|m| m.is_dir()).unwrap_or(false) {
        return Err(AppError::c("fs.targetIsFolder"));
    }
    if path.parent().is_none() {
        return Err(AppError::c("fs.targetInvalid"));
    }

    let previous = super::timeline::before(&app, &root_path, &rel, &path);
    // Atomic write: temp file + rename, so a mid-write crash cannot corrupt the source
    paths::write_atomic(&path, content.as_bytes()).map_err(|e| AppError::io(&path, e))?;
    super::timeline::record(previous, &rel, Some(&content),auto.unwrap_or(false));

    let meta = fs::metadata(&path).map_err(|e| AppError::io(&path, e))?;
    Ok(SavedFile {
        size: meta.len(),
        mtime: mtime_of(Some(&meta)),
    })
}

/// Attachments live outside every project, under Tide's own cache directory.
///
/// Keeping them in the workspace meant writing into the user's repository (`.tide/`, plus a line in
/// `.git/info/exclude`). That is the tool reaching into someone's repo for its own scratch data,
/// which is not ours to decide. The cache directory is disposable, needs no ignore rules, and is
/// cleared by the same retention window on startup.
const ATTACHMENT_RETENTION_DAYS: u64 = 7;

/// Stable per-project subdirectory name. FNV-1a keeps the hash dependency-free and identical across
/// runs; a cryptographic hash buys nothing here.
fn project_bucket(root: &Path) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in root.to_string_lossy().as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{hash:016x}")
}

/// `<cache>/attachments/<project bucket>`, created on demand.
fn attachment_dir(app: &AppHandle, root: &Path) -> AppResult<PathBuf> {
    let base = app
        .path()
        .app_cache_dir()
        .map_err(|e| AppError::p("config.noDir", [("error", e.to_string())]))?
        .join("attachments")
        .join(project_bucket(root));
    fs::create_dir_all(&base).map_err(|e| AppError::io(&base, e))?;
    Ok(base)
}

/// Delete Tide-created attachments past the retention window, across every project bucket.
///
/// Runs at startup and after each write; no timer and no watcher. Only names Tide itself generates
/// are removed, so a file the user placed there by hand is never touched, and symlinks are skipped
/// so a planted link cannot redirect the delete outside the cache.
pub fn prune_attachments(app: &AppHandle) {
    if let Ok(dir) = app.path().app_cache_dir() {
        prune_attachment_root(&dir.join("attachments"));
    }
}

/// The testable half: walks `<base>/<bucket>/<file>` and applies the retention rule.
fn prune_attachment_root(base: &Path) {
    let cutoff = SystemTime::now()
        .checked_sub(Duration::from_secs(ATTACHMENT_RETENTION_DAYS * 24 * 60 * 60))
        .unwrap_or(UNIX_EPOCH);
    let Ok(buckets) = fs::read_dir(base) else { return };
    for bucket in buckets.flatten() {
        let Ok(entries) = fs::read_dir(bucket.path()) else { continue };
        let mut kept = 0usize;
        for entry in entries.flatten() {
            let Ok(meta) = fs::symlink_metadata(entry.path()) else { continue };
            if !meta.is_file() {
                continue;
            }
            let Some(name) = entry.file_name().to_str().map(str::to_string) else { continue };
            if !is_attachment_name(&name) {
                kept += 1;
                continue;
            }
            // An unreadable mtime means "do not delete": guessing could remove a fresh file.
            if meta.modified().map(|at| at < cutoff).unwrap_or(false) {
                let _ = fs::remove_file(entry.path());
            } else {
                kept += 1;
            }
        }
        // An empty bucket is a project that has not attached anything this week; drop it too.
        if kept == 0 {
            let _ = fs::remove_dir(bucket.path());
        }
    }
}

/// `<base36 millis>-<random>.<image ext>`, the exact shape the composer generates.
///
/// The lengths matter: `Date.now().toString(36)` is 8 characters today and fits 6..=12 for any
/// plausible clock, and the random suffix is exactly 6. Requiring both keeps a hand-made name such
/// as `keep-me.png` out of the prune set, which age alone would otherwise sweep up.
fn is_attachment_name(name: &str) -> bool {
    let Some((stem, ext)) = name.rsplit_once('.') else { return false };
    if !IMAGE_EXTS.contains(&ext.to_ascii_lowercase().as_str()) {
        return false;
    }
    let Some((stamp, random)) = stem.split_once('-') else { return false };
    let plain = |part: &str, min: usize, max: usize| {
        (min..=max).contains(&part.len())
            && part.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
    };
    plain(stamp, 6, 12) && plain(random, 6, 6)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredAttachment {
    pub size: u64,
    pub mtime: i64,
    /// Absolute path in Tide's cache; the model opens it with its own file tools.
    pub path: String,
}

/// Store a pasted or dropped image under Tide's cache and return its absolute path.
///
/// The path, not the bytes, is what reaches the model: the CLI opens it with its own tools. Absolute
/// because the file deliberately lives outside the workspace (see [`attachment_dir`]).
#[tauri::command(async)]
pub fn write_binary_file(
    app: AppHandle,
    window: tauri::Window,
    state: State<'_, AppState>,
    root: String,
    name: String,
    bytes: Vec<u8>,
) -> AppResult<StoredAttachment> {
    // Still authorizes the workspace: attachments belong to a project, and a request for a project
    // this window does not hold must fail even though nothing is written inside it.
    let root_path = state.authorize_window(window.label(), &root)?;
    let ext = Path::new(&name)
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    if !IMAGE_EXTS.contains(&ext.as_str()) {
        return Err(AppError::p("fs.unsupportedImage", [("ext", ext.clone())]));
    }
    if bytes.is_empty() {
        return Err(AppError::c("fs.targetInvalid"));
    }
    if bytes.len() as u64 > MAX_IMAGE_BYTES {
        return Err(AppError::p(
            "fs.imageTooLarge",
            [("size", human_size(bytes.len() as u64)), ("limit", "32MB".to_string())],
        ));
    }
    // The caller supplies only a file name; the directory is Tide's, so a request cannot steer the
    // write anywhere else.
    let file_name = Path::new(&name)
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or_else(|| AppError::c("fs.targetInvalid"))?;
    let dir = attachment_dir(&app, &root_path)?;
    let path = dir.join(file_name);
    paths::write_atomic(&path, &bytes).map_err(|e| AppError::io(&path, e))?;
    prune_attachments(&app);
    // Authorize only the image this window just pasted, never its cache directory.
    let path = state.register_file(window.label(), &path)?;
    let meta = fs::metadata(&path).map_err(|e| AppError::io(&path, e))?;
    Ok(StoredAttachment {
        size: meta.len(),
        mtime: mtime_of(Some(&meta)),
        path: path.to_string_lossy().into_owned(),
    })
}

#[tauri::command(async)]
pub fn create_entry(
    state: State<'_, AppState>,
    root: String,
    rel: String,
    kind: String,
) -> AppResult<()> {
    let root_path = state.authorize(&root)?;
    if rel.is_empty() {
        return Err(AppError::c("fs.missingName"));
    }
    validate_rel_name(&rel)?;
    let path = resolve_in_root(&root_path, &rel)?;
    assert_inside(&root_path, &path)?;
    if path.exists() {
        return Err(AppError::c("fs.alreadyExists"));
    }
    if kind == "dir" {
        fs::create_dir_all(&path)?;
    } else {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)?;
    }
    Ok(())
}

#[tauri::command(async)]
pub fn rename_entry(
    app: AppHandle,
    state: State<'_, AppState>,
    root: String,
    from: String,
    to: String,
) -> AppResult<()> {
    let root_path = state.authorize(&root)?;
    if from.is_empty() || to.is_empty() {
        return Err(AppError::c("path.empty"));
    }
    validate_rel_name(&to)?;
    let src = resolve_in_root(&root_path, &from)?;
    let dst = resolve_in_root(&root_path, &to)?;
    assert_inside(&root_path, &src)?;
    assert_inside(&root_path, &dst)?;
    if !src.exists() {
        return Err(AppError::p("fs.sourceMissing", [("path", src.display().to_string())]));
    }

    rename_workspace_entry(&src, &dst)?;
    super::timeline::renamed(&app,&root_path,&from,&to);
    Ok(())
}

// A case-insensitive volume can resolve both spellings to the same entry.
// Never infer identity from folded names alone (case-sensitive NTFS directories).
fn same_entry_case_change(src: &Path, dst: &Path) -> bool {
    if !cfg!(windows) || src.parent() != dst.parent() || src == dst {
        return false;
    }
    let (Some(a), Some(b)) = (src.file_name(), dst.file_name()) else {
        return false;
    };
    if a.to_string_lossy().to_lowercase() != b.to_string_lossy().to_lowercase() {
        return false;
    }
    // Canonicalization follows links; distinct links can share a target.
    for path in [src, dst] {
        if !fs::symlink_metadata(path).is_ok_and(|m| !m.is_symlink()) {
            return false;
        }
    }
    matches!((src.canonicalize(), dst.canonicalize()), (Ok(a), Ok(b)) if a == b)
}

fn rename_workspace_entry(src: &Path, dst: &Path) -> AppResult<()> {
    if dst.exists() && !same_entry_case_change(src, dst) {

        return Err(AppError::p("fs.targetExists", [("path", dst.display().to_string())]));
    }
    // rename can fail transiently on Windows when the file is held (antivirus / indexer); retry
    paths::rename_retry(src, dst).map_err(|e| AppError::io(dst, e))?;
    Ok(())
}

#[derive(serde::Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum DeleteMode {
    Trash,
    Permanent,
}

/// Delete one authorized workspace entry. Trash failure never falls back to a permanent delete.
fn delete_entry_in_root(root_path: &Path, rel: &str, mode: DeleteMode) -> AppResult<()> {
    if rel.is_empty() {
        return Err(AppError::c("fs.cannotDeleteRoot"));
    }
    let path = resolve_in_root(root_path, rel)?;
    if path == root_path {
        return Err(AppError::c("fs.cannotDeleteRoot"));
    }
    // symlink_metadata identifies the link itself, so deletion never follows its target.
    let meta = fs::symlink_metadata(&path).map_err(|e| AppError::io(&path, e))?;
    // Guard the entry's own location. For a final symlink, canonicalizing the whole path would inspect
    // its target instead; only the containing directory must stay inside the workspace.
    let guard = if meta.file_type().is_symlink() {
        path.parent().unwrap_or(&path)
    } else {
        &path
    };
    assert_inside(root_path, guard)?;
    match mode {
        DeleteMode::Trash => {
            trash::delete(&path).map_err(|error| {
                AppError::p(
                    "fs.trashFailed",
                    [
                        ("path", path.display().to_string()),
                        ("error", error.to_string()),
                    ],
                )
            })?;
        }
        DeleteMode::Permanent => {
            if meta.is_dir() {
                fs::remove_dir_all(&path).map_err(|e| AppError::io(&path, e))?;
            } else {
                fs::remove_file(&path).map_err(|e| AppError::io(&path, e))?;
            }
        }
    }
    Ok(())
}

#[tauri::command(async)]
pub fn delete_entry(
    app: AppHandle,
    state: State<'_, AppState>,
    root: String,
    rel: String,
    mode: Option<DeleteMode>,
) -> AppResult<()> {
    let root_path = state.authorize(&root)?;
    let path = resolve_in_root(&root_path, &rel)?;
    if !path.is_symlink() && path.is_file() && assert_inside(&root_path, &path).is_ok() {
        super::timeline::record(super::timeline::before(&app, &root_path, &rel, &path),&rel,None,false);
    }
    delete_entry_in_root(&root_path, &rel, mode.unwrap_or(DeleteMode::Trash))
}

// The webview uses UTF-16 comparisons for binary search, including for astral filenames.
fn sort_index(files: &mut [String]) {
    if files.iter().all(|path| path.is_ascii()) {
        files.sort_unstable();
    } else {
        files.sort_unstable_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    }
}

fn read_index(reader: impl std::io::BufRead, cap: usize) -> std::io::Result<(Vec<String>, bool)> {
    let mut files = Vec::new();
    for record in reader.split(0) {
        let bytes = record?;
        if bytes.is_empty() {
            continue;
        }
        if files.len() == cap {
            return Ok((files, true));
        }
        files.push(String::from_utf8(bytes).unwrap_or_else(|err| {
            String::from_utf8_lossy(err.as_bytes()).into_owned()
        }));
    }
    Ok((files, false))
}

/// Index from `git ls-files`: respects .gitignore and scans large repos in tens of ms.
/// Only tracked plus non-ignored untracked files, so build artifacts never eat the quota.
fn git_index(root: &Path, cap: usize) -> Option<(Vec<String>, bool)> {
    use std::process::Stdio;

    let mut child = proc::command("git")
        .arg("-C")
        .arg(root)
        .args(["ls-files", "-z", "--cached", "--others", "--exclude-standard"])
        .env("GIT_OPTIONAL_LOCKS", "0")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()
        .ok()?;
    // Stop after the first excess path. Always close the pipe and reap Git, including on read failure.
    let result = child
        .stdout
        .take()
        .and_then(|pipe| read_index(std::io::BufReader::new(pipe), cap).ok());
    if !matches!(&result, Some((_, false))) {
        let _ = child.kill();
    }
    let status = child.wait().ok()?;
    let (mut files, truncated) = result?;
    if !truncated && !status.success() {
        return None;
    }
    sort_index(&mut files);
    Some((files, truncated))
}

/// Fallback index: walk by .gitignore rules for non-git repos, skipping heavy directories.
fn walk_index(root: &Path, cap: usize) -> (Vec<String>, bool) {
    let mut out: Vec<String> = Vec::with_capacity(256);
    let mut stack: Vec<(std::path::PathBuf, String, usize)> = vec![(root.to_path_buf(), String::new(), 0)];
    let mut truncated = false;

    while let Some((dir, rel, depth)) = stack.pop() {
        if out.len() >= cap {
            truncated = true;
            break;
        }
        if depth > MAX_INDEX_DEPTH {
            continue;
        }
        let rd = match fs::read_dir(&dir) {
            Ok(r) => r,
            Err(_) => continue,
        };
        for entry in rd.flatten() {
            if out.len() >= cap {
                truncated = true;
                break;
            }
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if name == ".DS_Store" {
                continue;
            }
            let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
            if is_dir {
                if SKIP_DIRS.contains(&name.as_ref()) {
                    continue;
                }
                stack.push((entry.path(), join_rel(&rel, &name), depth + 1));
            } else {
                out.push(join_rel(&rel, &name));
            }
        }
    }

    sort_index(&mut out);
    (out, truncated)
}

/// Lightweight index for quick open. git first (fast, respects .gitignore), else a directory walk.
/// Returns relative path strings only; the frontend derives names on demand to save memory.
#[tauri::command(async)]
pub fn list_files(state: State<'_, AppState>, root: String, limit: usize) -> AppResult<FileIndex> {
    let root_path = state.authorize(&root)?;
    let cap = limit.clamp(1, MAX_INDEX_FILES);

    let (files, truncated) = if looks_like_repo(&root_path) {
        git_index(&root_path, cap).unwrap_or_else(|| walk_index(&root_path, cap))
    } else {
        walk_index(&root_path, cap)
    };

    Ok(FileIndex { files, truncated })
}

/// Metadata only, used to tell whether a dropped item is a file or a folder
#[tauri::command(async)]
pub fn path_info(path: String) -> AppResult<PathInfo> {
    let p = Path::new(&path);
    let meta = fs::metadata(p)?;
    Ok(PathInfo {
        is_dir: meta.is_dir(),
        is_file: meta.is_file(),
        name: p
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default(),
    })
}

/// Turn startup args into "workspace roots to open + one file to open".
///
/// File arguments remain exact paths. Opening a file from Finder / Explorer must not silently
/// turn its parent directory into a project; the frontend can open it as an external file instead.
/// Only resolves candidate paths: authorization + watcher registration happen when the window
/// calls open_folder or grant_file.
// A NUL cannot occur in a path. Keep the location attached through the single-instance queue.
fn launch_path(arg: &str) -> (&str, String) {
    if Path::new(arg).exists() {
        return (arg, String::new());
    }
    let positive = |v: &str| v.parse::<u32>().ok().filter(|n| *n > 0);
    if let Some((prefix, last)) = arg.rsplit_once(':') {
        if let Some(n) = positive(last) {
            if Path::new(prefix).is_file() {
                return (prefix, format!("\0{n}\x001"));
            }
            if let Some((path, line)) = prefix.rsplit_once(':') {
                if let Some(row) = positive(line) {
                    return (path, format!("\0{row}\0{n}"));
                }
            }
        }
    }
    (arg, String::new())
}

pub fn parse_start_args(args: impl Iterator<Item = String>) -> StartTarget {
    let mut roots: Vec<String> = Vec::new();
    let mut file: Option<String> = None;

    for arg in args {
        if arg.starts_with('-') {
            continue;
        }
        let (raw, location) = launch_path(&arg);
        let path = Path::new(raw);
        if location.is_empty() && path.is_dir() {
            if let Ok(canon) = paths::canon(path) {
                roots.push(canon.to_string_lossy().to_string());
            }
        } else if path.is_file() {
            // File launches intentionally open one selected file, not its containing directory
            // and not every file in a multi-selection.
            if file.is_none() {
                if let Ok(canon) = paths::canon(path) {
                    file = Some(canon.to_string_lossy().into_owned() + &location);
                }
            }
        }
    }

    StartTarget { roots, file }
}

/// Convert OS file-open URLs to paths. macOS reports Finder's "Open with" action through
/// `RunEvent::Opened`, separately from process arguments.
pub fn opened_url_paths(urls: impl IntoIterator<Item = tauri::Url>) -> Vec<String> {
    urls.into_iter()
        .filter_map(|url| url.to_file_path().ok())
        .map(|path| path.to_string_lossy().into_owned())
        .collect()
}

/// Open from CLI / file manager: directories open as workspaces; only the first file is opened.
#[tauri::command(async)]
pub fn start_target(_state: State<'_, AppState>) -> AppResult<StartTarget> {
    Ok(parse_start_args(std::env::args().skip(1)))
}

/// Name validation for create / rename: reject Windows invalid chars and reserved device names
/// up front, otherwise the syscall returns an opaque IO error.
fn validate_rel_name(rel: &str) -> AppResult<()> {
    for segment in rel.split('/') {
        if let Some(reason) = paths::invalid_name_reason(segment) {
            return Err(AppError::p(
                "fs.invalidName",
                [
                    ("name", segment.to_string()),
                    ("reason", reason.to_string()),
                ],
            ));
        }
    }
    Ok(())
}

/// Reveal a path in the system file manager.
/// The three platforms differ a lot, and Windows explorer returns non-zero even on success,
/// so whether to check the exit status is per platform too.
#[cfg(target_os = "macos")]
fn open_in_file_manager(path: &Path) -> std::io::Result<std::process::ExitStatus> {
    let mut cmd = proc::command("open");
    cmd.arg("-R").arg(path);
    cmd.status()
}

#[cfg(windows)]
fn open_in_file_manager(path: &Path) -> std::io::Result<std::process::ExitStatus> {
    let mut cmd = proc::command("explorer");
    // `/select,` must be joined with the path in one argument
    cmd.arg(format!("/select,{}", path.display()));
    cmd.status()
}

#[cfg(all(unix, not(target_os = "macos")))]
fn open_in_file_manager(path: &Path) -> std::io::Result<std::process::ExitStatus> {
    let dir = if path.is_dir() {
        path
    } else {
        path.parent().unwrap_or(path)
    };
    let mut cmd = proc::command("xdg-open");
    cmd.arg(dir);
    cmd.status()
}

/// explorer.exe returns non-zero even on success, so exit status cannot mean failure on Windows
const REVEAL_CHECKS_STATUS: bool = !cfg!(windows);

pub(crate) fn reveal_in_file_manager(path: &Path) -> AppResult<()> {
    let status = open_in_file_manager(path)
        .map_err(|e| AppError::p("fs.revealFailed", [("error", e.to_string())]))?;
    if REVEAL_CHECKS_STATUS && !status.success() {
        return Err(AppError::c("fs.revealStatus"));
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn open_directory_process(path: &Path) -> std::io::Result<std::process::ExitStatus> {
    proc::command("open").arg(path).status()
}

#[cfg(windows)]
fn open_directory_process(path: &Path) -> std::io::Result<std::process::ExitStatus> {
    proc::command("explorer").arg(path).status()
}

#[cfg(all(unix, not(target_os = "macos")))]
fn open_directory_process(path: &Path) -> std::io::Result<std::process::ExitStatus> {
    proc::command("xdg-open").arg(path).status()
}

/// Open a directory itself in the system file manager, unlike `reveal_in_file_manager`
/// which selects it inside its parent.
pub(crate) fn open_directory_in_file_manager(path: &Path) -> AppResult<()> {
    let status = open_directory_process(path)
        .map_err(|e| AppError::p("fs.revealFailed", [("error", e.to_string())]))?;
    if !cfg!(windows) && !status.success() {
        return Err(AppError::c("fs.revealStatus"));
    }
    Ok(())
}

/// Resolve a contained path and return it only when it is a real directory. Files, missing
/// entries and symlinks keep going through the normal editor flow and its existing errors.
fn contained_directory_target(root: &Path, rel: &str) -> AppResult<Option<PathBuf>> {
    let path = resolve_in_root(root, rel)?;
    assert_inside(root, &path)?;
    match fs::symlink_metadata(&path) {
        Ok(meta) if meta.file_type().is_dir() => Ok(Some(path)),
        Ok(_) => Ok(None),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(AppError::io(&path, error)),
    }
}

#[tauri::command(async)]
pub fn open_agent_path(
    state: State<'_, AppState>,
    root: String,
    rel: String,
) -> AppResult<AgentPathAction> {
    let root_path = state.authorize(&root)?;
    let Some(directory) = contained_directory_target(&root_path, &rel)? else {
        return Ok(AgentPathAction::File);
    };
    open_directory_in_file_manager(&directory)?;
    Ok(AgentPathAction::OpenedDirectory)
}

#[tauri::command(async)]
pub fn reveal_in_finder(state: State<'_, AppState>, root: String, rel: String) -> AppResult<()> {
    let root_path = state.authorize(&root)?;
    // empty rel = reveal the workspace root itself
    let path = if rel.is_empty() {
        root_path
    } else {
        let path = resolve_in_root(&root_path, &rel)?;
        assert_inside(&root_path, &path)?;
        path
    };
    reveal_in_file_manager(&path)
}

#[cfg(test)]
mod tests {

    #[cfg(windows)]
    #[test]
    fn case_only_rename_preserves_bytes_and_rejects_collisions() {
        let dir = TestDir::new();
        let src = dir.root.join("QA中文.txt");
        let dst = dir.root.join("qa中文.txt");
        let other = dir.root.join("other.txt");
        std::fs::write(&src, b"original").unwrap();
        std::fs::write(&other, b"other").unwrap();
        super::rename_workspace_entry(&src, &dst).unwrap();
        assert!(std::fs::read_dir(&dir.root)
            .unwrap()
            .any(|e| e.unwrap().file_name() == "qa中文.txt"));
        assert!(super::rename_workspace_entry(&dst, &other).is_err());
        assert_eq!(std::fs::read(dst).unwrap(), b"original");
        assert_eq!(std::fs::read(other).unwrap(), b"other");
    }


    use super::{
        contained_directory_target, delete_entry_in_root, is_attachment_name, parse_start_args,
        project_bucket, prune_attachment_root, readable_metadata, DeleteMode,
        ATTACHMENT_RETENTION_DAYS,
    };
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    #[test]
    fn directory_pages_reuse_sorted_entries_until_refresh_or_invalidation() {
        let dir = TestDir::new();
        for name in ["z", "B", "a"] {
            std::fs::write(dir.root.join(name), "x").unwrap();
        }
        let cache = parking_lot::Mutex::new(super::DirectoryPages::default());
        let read = |offset| super::directory_listing(
            &cache, &dir.root, &dir.root, "", Some(UNIX_EPOCH), offset, 1,
        ).unwrap();
        let first = read(0);
        assert_eq!(first.entries[0].name, "a");
        assert!(std::sync::Arc::ptr_eq(&first, &read(1)));
        let fresh = read(0);
        assert!(!std::sync::Arc::ptr_eq(&first, &fresh));
        cache.lock().invalidate(&dir.root);
        assert!(!std::sync::Arc::ptr_eq(&fresh, &read(1)));
        read(2);
        assert!(cache.lock().listings.is_empty());
    }

    #[test]
    fn index_stops_after_first_excess_path_and_handles_exact_limit() {
        let mut input = &b"b\0a\0extra\0tail\0"[..];
        let (files, truncated) = super::read_index(&mut input, 2).unwrap();
        assert!(truncated);
        assert_eq!(files, ["b", "a"]);
        assert_eq!(input, b"tail\0");
        let (exact, truncated) = super::read_index(&b"b\0a\0"[..], 2).unwrap();
        assert!(!truncated);
        assert_eq!(exact, files);
    }

    #[test]
    fn index_order_matches_webview_utf16_binary_search() {
        let mut files = ["\u{e000}", "z", "\u{10000}", "a"].map(str::to_owned);
        super::sort_index(&mut files);
        assert_eq!(files, ["a", "z", "\u{10000}", "\u{e000}"]);
    }

    static NEXT_DIR: AtomicU64 = AtomicU64::new(0);

    struct TestDir {
        root: PathBuf,
    }

    impl TestDir {
        fn new() -> Self {
            let timestamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
            let ordinal = NEXT_DIR.fetch_add(1, Ordering::Relaxed);
            let root = std::env::temp_dir().join(format!(
                "tide-fs-symlink-{}-{timestamp}-{ordinal}",
                std::process::id(),
            ));
            std::fs::create_dir_all(&root).unwrap();
            Self {
                root: crate::paths::canon(&root).unwrap(),
            }
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn image_preview_accepts_exact_files_and_bounds_the_read() {
        let dir = TestDir::new();
        let file = dir.root.join("shot.PNG");
        std::fs::write(&file, b"\x89PNG\0").unwrap();
        assert_eq!(super::read_image_in_root(&file, "").unwrap(), b"\x89PNG\0");
        assert!(super::read_image_in_root(&dir.root, "../shot.PNG").is_err());
        std::fs::write(dir.root.join("text.svg"), "<svg/>").unwrap();
        assert!(super::read_image_in_root(&dir.root, "text.svg").is_err());
        std::fs::File::create(&file).unwrap().set_len(super::MAX_IMAGE_BYTES + 1).unwrap();
        assert_eq!(super::read_image_in_root(&file, "").unwrap_err().code, "fs.imageTooLarge");
    }

    #[test]
    fn audio_preview_preserves_bytes_and_rejects_invalid_targets() {
        let dir = TestDir::new();
        let read = |rel| super::read_audio_in_root(&dir.root, rel);
        let file = dir.root.join("tone.WAV");
        std::fs::write(&file, b"RIFF\0\xff").unwrap();
        assert_eq!(read("tone.WAV").unwrap(), b"RIFF\0\xff");
        std::fs::write(dir.root.join("other.txt"), "text").unwrap();
        std::fs::create_dir(dir.root.join("folder.mp3")).unwrap();
        assert!(read("other.txt").is_err());
        assert!(read("folder.mp3").is_err());
        assert!(read("../tone.WAV").is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink("tone.WAV", dir.root.join("link.wav")).unwrap();
            assert_eq!(read("link.wav").unwrap_err().code, "fs.symlinkUnsupported");
        }
        std::fs::File::create(file).unwrap().set_len(super::MAX_READ_BYTES + 1).unwrap();
        assert!(read("tone.WAV").is_err());
    }

    /// Exercise Git's actual repository and ignore rules in a temporary directory.
    fn init_repo(root: &Path) {
        let status = crate::proc::command("git")
            .args(["init", "--quiet"])
            .current_dir(root)
            .status()
            .expect("git init");
        assert!(status.success(), "git init failed");
    }

    #[test]
    fn quick_open_git_index_respects_ignores_and_works_after_truncation() {
        let dir = TestDir::new();
        init_repo(&dir.root);
        std::fs::write(dir.root.join(".gitignore"), "ignored.txt\n!new file.ts\n").unwrap();
        for name in ["tracked.ts", "new file.ts", "ignored.txt"] {
            std::fs::write(dir.root.join(name), "fixture").unwrap();
        }
        let status = crate::proc::command("git")
            .current_dir(&dir.root)
            .args(["add", "-f", "--", ".gitignore", "tracked.ts"])
            .status()
            .unwrap();
        assert!(status.success());

        let (limited, truncated) = super::git_index(&dir.root, 1).unwrap();
        assert!(truncated);
        assert_eq!(limited.len(), 1);
        let (full, truncated) = super::git_index(&dir.root, 3).unwrap();
        assert!(!truncated);
        assert_eq!(full, [".gitignore", "new file.ts", "tracked.ts"]);
        assert!(full.contains(&limited[0]));
    }

    #[test]
    fn attachment_names_are_only_the_shape_tide_generates() {
        assert!(is_attachment_name("m5x1a2-9f3k2a.png"));
        assert!(is_attachment_name("m5x1a2-9f3k2a.JPEG"));
        // Anything the user might have put there by hand must never be a prune candidate.
        for name in [
            "notes.png",
            "screenshot 2026.png",
            "m5x1a2-9f3k2a.txt",
            "m5x1a2.png",
            "m5x1a2-9f3k2a-b.png",
            "-9f3k2a.png",
            "m5x1a2-.png",
            "M5X1A2-9F3K2A.png",
        ] {
            assert!(!is_attachment_name(name), "{name} must not be pruned");
        }
    }

    #[test]
    fn pruning_removes_only_stale_tide_attachments_and_empty_buckets() {
        let dir = TestDir::new();
        let bucket = dir.root.join("attachments").join("abc123");
        std::fs::create_dir_all(&bucket).unwrap();
        let stale = bucket.join("m5x1a2-9f3k2a.png");
        let fresh = bucket.join("m5x1a3-aaaaaa.png");
        let foreign = bucket.join("keep-me.png");
        for path in [&stale, &fresh, &foreign] {
            std::fs::write(path, "bytes").unwrap();
        }
        let old = SystemTime::now() - Duration::from_secs((ATTACHMENT_RETENTION_DAYS + 1) * 24 * 60 * 60);
        // Age the stale candidate and the hand-made file; only the recognisable name may go.
        for path in [&stale, &foreign] {
            std::fs::File::options().write(true).open(path).unwrap().set_modified(old).unwrap();
        }

        prune_attachment_root(&dir.root.join("attachments"));

        assert!(!stale.exists(), "a stale Tide attachment is removed");
        assert!(fresh.exists(), "a fresh Tide attachment stays");
        assert!(foreign.exists(), "a hand-made file stays however old it is");
        assert!(bucket.exists(), "a bucket with surviving files stays");
    }

    #[test]
    fn pruning_drops_a_bucket_that_emptied_out() {
        let dir = TestDir::new();
        let bucket = dir.root.join("attachments").join("gone");
        std::fs::create_dir_all(&bucket).unwrap();
        let stale = bucket.join("m5x1a2-9f3k2a.png");
        std::fs::write(&stale, "bytes").unwrap();
        let old = SystemTime::now() - Duration::from_secs((ATTACHMENT_RETENTION_DAYS + 1) * 24 * 60 * 60);
        std::fs::File::options().write(true).open(&stale).unwrap().set_modified(old).unwrap();

        prune_attachment_root(&dir.root.join("attachments"));

        // Leaving empty per-project folders behind would accumulate one directory per project forever.
        assert!(!bucket.exists(), "an emptied bucket is removed");
    }

    #[test]
    fn project_buckets_are_stable_and_distinct() {
        let a = project_bucket(Path::new("/Users/me/project-a"));
        let b = project_bucket(Path::new("/Users/me/project-b"));
        assert_eq!(a, project_bucket(Path::new("/Users/me/project-a")), "same project, same bucket");
        assert_ne!(a, b, "different projects must not share a bucket");
        assert_eq!(a.len(), 16);
    }

    #[test]
    fn pages_keep_split_unicode_and_follow_appends() {
        let dir = TestDir::new();
        let path = dir.root.join("app.log");
        let prefix = "x".repeat(super::PAGE as usize - 1);
        std::fs::write(&path, format!("{prefix}🌊end")).unwrap();
        let read = |offset| super::text_page(&dir.root, "app.log", offset).unwrap().2;
        assert_eq!(read(Some(0)), format!("{prefix}🌊"));
        assert_eq!(read(Some(super::PAGE)), "end");
        assert!(read(None).ends_with("🌊end"));
        std::fs::write(&path, "rotated").unwrap();
        assert_eq!(read(None), "rotated");
        assert!(super::text_page(&dir.root, "../notes.md", None).is_err());
    }

    #[test]
    fn a_single_file_launch_does_not_open_its_parent_as_a_workspace() {
        let dir = TestDir::new();
        let file = dir.root.join("notes.md");
        std::fs::write(&file, "hello").unwrap();

        let target = parse_start_args([file.to_string_lossy().into_owned()].into_iter());

        assert!(target.roots.is_empty());
        assert_eq!(target.file.as_deref(), Some(file.to_string_lossy().as_ref()));
        let at = parse_start_args([format!("{}:12:3", file.display())].into_iter());
        assert_eq!(at.file, Some(format!("{}\x0012\x003", file.display())));
        let at = parse_start_args([format!("{}:7", file.display())].into_iter());
        assert_eq!(at.file, Some(format!("{}\x007\x001", file.display())));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn finder_open_urls_are_converted_to_exact_file_paths() {
        let dir = TestDir::new();
        let file = dir.root.join("notes with spaces.md");
        std::fs::write(&file, "hello").unwrap();
        let url = tauri::Url::from_file_path(&file).expect("file URL");

        assert_eq!(
            super::opened_url_paths([url]),
            vec![file.to_string_lossy().into_owned()]
        );
    }

    // Dropping a folder onto Tide's Dock icon is a Finder open-document event, not process args:
    // macOS hands it to `RunEvent::Opened`, and the folder must open as a project root, never a file.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_dropped_folder_url_opens_as_a_project_root() {
        let dir = TestDir::new();
        let workspace = dir.root.join("dropped workspace");
        std::fs::create_dir(&workspace).unwrap();
        let url = tauri::Url::from_file_path(&workspace).expect("folder URL");

        let paths = super::opened_url_paths([url]);
        assert_eq!(paths, vec![workspace.to_string_lossy().into_owned()]);

        let target = parse_start_args(paths.into_iter());
        assert_eq!(target.roots, vec![workspace.to_string_lossy().to_string()]);
        assert!(target.file.is_none(), "a folder drop is a workspace, never a file");
    }

    #[test]
    fn startup_opens_only_the_first_file_and_keeps_explicit_directories() {
        let dir = TestDir::new();
        let project = dir.root.join("project");
        std::fs::create_dir(&project).unwrap();
        let first = project.join("first.rs");
        let second = project.join("second.rs");
        std::fs::write(&first, "fn main() {}").unwrap();
        std::fs::write(&second, "fn main() {}").unwrap();

        let target = parse_start_args(
            [
                project.to_string_lossy().into_owned(),
                first.to_string_lossy().into_owned(),
                second.to_string_lossy().into_owned(),
            ]
            .into_iter(),
        );

        assert_eq!(target.roots, vec![project.to_string_lossy().to_string()]);
        assert_eq!(target.file.as_deref(), Some(first.to_string_lossy().as_ref()));
    }

    #[test]
    fn agent_links_open_only_real_directories_inside_the_workspace() {
        let dir = TestDir::new();
        let folder = dir.root.join("src");
        let file = dir.root.join("README.md");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(&file, "hello").unwrap();

        assert_eq!(
            contained_directory_target(&dir.root, "src").unwrap(),
            Some(folder)
        );
        assert_eq!(contained_directory_target(&dir.root, "README.md").unwrap(), None);
        assert_eq!(contained_directory_target(&dir.root, "missing").unwrap(), None);
        assert_eq!(
            contained_directory_target(&dir.root, "../outside").unwrap_err().code,
            "path.invalid"
        );
        assert_eq!(
            contained_directory_target(&dir.root, "/outside").unwrap_err().code,
            "path.invalid"
        );
    }

    #[cfg(unix)]
    #[test]
    fn agent_links_never_follow_directory_symlinks() {
        use std::os::unix::fs::symlink;

        let dir = TestDir::new();
        let outside = TestDir::new();
        std::fs::create_dir(dir.root.join("real-dir")).unwrap();
        std::fs::create_dir(outside.root.join("outside-dir")).unwrap();
        symlink("real-dir", dir.root.join("inside-link")).unwrap();
        symlink(outside.root.join("outside-dir"), dir.root.join("escape-link")).unwrap();

        assert_eq!(contained_directory_target(&dir.root, "inside-link").unwrap(), None);
        assert_eq!(
            contained_directory_target(&dir.root, "escape-link").unwrap_err().code,
            "path.outsideWorkspace"
        );
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_are_leaf_entries_and_fail_the_read_guard() {
        use super::dir_entry_info;
        use std::os::unix::fs::symlink;

        let dir = TestDir::new();
        let outside = TestDir::new();
        std::fs::write(dir.root.join("target.txt"), "target").unwrap();
        std::fs::create_dir(dir.root.join("target-dir")).unwrap();
        std::fs::write(outside.root.join("secret.txt"), "secret").unwrap();
        symlink("target.txt", dir.root.join("file-link")).unwrap();
        symlink("target-dir", dir.root.join("dir-link")).unwrap();
        symlink("missing", dir.root.join("dangling-link")).unwrap();
        symlink(outside.root.join("secret.txt"), dir.root.join("escape-link")).unwrap();

        let entries: Vec<_> = std::fs::read_dir(&dir.root)
            .unwrap()
            .map(|entry| dir_entry_info("", entry.unwrap()).unwrap())
            .collect();
        let entry = |name: &str| entries.iter().find(|entry| entry.name == name).unwrap();

        assert!(!entry("target.txt").is_symlink);
        assert!(!entry("target.txt").is_dir);
        assert!(!entry("target-dir").is_symlink);
        assert!(entry("target-dir").is_dir);
        for name in ["file-link", "dir-link", "dangling-link", "escape-link"] {
            assert!(entry(name).is_symlink, "{name} should be marked as a symlink");
            assert!(!entry(name).is_dir, "{name} should remain a leaf entry");
        }

        for name in ["file-link", "dir-link", "dangling-link"] {
            let error = readable_metadata(&dir.root, &dir.root.join(name)).unwrap_err();
            assert_eq!(error.code, "fs.symlinkUnsupported");
        }

        // Workspace containment stays the first security boundary, even for symlinks.
        let error = readable_metadata(&dir.root, &dir.root.join("escape-link")).unwrap_err();
        assert_eq!(error.code, "path.outsideWorkspace");
    }

    #[test]
    fn permanent_delete_removes_a_directory_and_its_nested_contents() {
        let dir = TestDir::new();
        let nested = dir.root.join("folder").join("deep");
        std::fs::create_dir_all(&nested).unwrap();
        std::fs::write(nested.join("note.txt"), "bytes").unwrap();

        delete_entry_in_root(&dir.root, "folder", DeleteMode::Permanent).unwrap();

        assert!(!dir.root.join("folder").exists());
    }

    #[cfg(unix)]
    #[test]
    fn permanent_delete_removes_a_symlink_without_following_it() {
        use std::os::unix::fs::symlink;

        let dir = TestDir::new();
        let outside = TestDir::new();
        let target = outside.root.join("keep.txt");
        std::fs::write(&target, "outside").unwrap();
        let link = dir.root.join("link");
        symlink(&target, &link).unwrap();

        delete_entry_in_root(&dir.root, "link", DeleteMode::Permanent).unwrap();

        assert!(std::fs::symlink_metadata(&link).is_err(), "the link itself is removed");
        assert!(target.exists(), "the symlink target stays untouched");
    }

    #[test]
    fn delete_rejects_the_root_and_paths_outside_the_workspace() {
        let dir = TestDir::new();
        let outside = TestDir::new();
        let outside_rel = format!(
            "../{}/keep.txt",
            outside.root.file_name().unwrap().to_string_lossy()
        );
        let outside_file = outside.root.join("keep.txt");
        std::fs::write(&outside_file, "keep").unwrap();

        let root_error = delete_entry_in_root(&dir.root, "", DeleteMode::Permanent).unwrap_err();
        assert_eq!(root_error.code, "fs.cannotDeleteRoot");
        let dot_root_error =
            delete_entry_in_root(&dir.root, ".", DeleteMode::Permanent).unwrap_err();
        assert_eq!(dot_root_error.code, "fs.cannotDeleteRoot");
        let escape_error =
            delete_entry_in_root(&dir.root, &outside_rel, DeleteMode::Permanent).unwrap_err();
        assert_eq!(escape_error.code, "path.invalid");
        assert_eq!(std::fs::read_to_string(&outside_file).unwrap(), "keep");
    }
}
