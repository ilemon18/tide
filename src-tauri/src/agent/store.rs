//! Chat transcript and open-tab persistence.
//!
//! The on-disk `v:1` record remains frontend-owned, but Rust owns its top-level shape so a page
//! can be read or patched without dropping messages that are outside the webview's working set.
//! Unknown header and message fields survive every read/write round trip.

mod history;
mod segments;
use segments::Index;
pub use history::{HistoryFilter, HistoryHit, TaskInfo};

use parking_lot::Mutex;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock, Weak};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::{AppHandle, Manager};

use crate::error::{AppError, AppResult};
use crate::paths;

// Bound one legacy file, index or isolated message, never the aggregate transcript.
const MAX_CHAT_BYTES: usize = 8 * 1024 * 1024;
const DEFAULT_PAGE_LIMIT: usize = 80;
const MAX_PAGE_LIMIT: usize = 500;
// Mirrors AGENT_CHAT_TITLE_MAX in src/store/agent.ts.
pub(super) const MAX_CHAT_TITLE_CHARS: usize = 120;
const RECENT_TEXT_BUDGET: usize = 512 * 1024;

// Shared by all windows; weak entries do not retain deleted chats forever.
fn document_lock(path: &Path) -> Arc<Mutex<()>> {
    static LOCKS: OnceLock<Mutex<HashMap<PathBuf, Weak<Mutex<()>>>>> = OnceLock::new();
    let mut locks = LOCKS.get_or_init(Mutex::default).lock();
    locks.retain(|_, lock| lock.strong_count() > 0);
    if let Some(lock) = locks.get(path).and_then(Weak::upgrade) {
        return lock;
    }
    let lock = Arc::new(Mutex::new(()));
    locks.insert(path.to_path_buf(), Arc::downgrade(&lock));
    lock
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AgentTabRef {
    pub id: String,
    pub root: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AgentTabs {
    pub tabs: Vec<AgentTabRef>,
    pub active: Option<String>,
}

pub type AgentChatRecord = Map<String, Value>;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentChatPage {
    pub header: AgentChatRecord,
    pub messages: Vec<Value>,
    pub has_earlier: bool,
    pub has_later: bool,
    pub total: usize,
    pub has_pending_question: bool,
    pub pending_message_id: Option<String>,
    pub has_unhandled_plan_action: bool,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentChatPatch {
    #[serde(default)]
    pub header: AgentChatRecord,
    #[serde(default)]
    pub upserts: Vec<Value>,
    #[serde(default)]
    pub remove_message_ids: Vec<String>,
    /// The writer omitted unchanged records. Request a full patch if the base disappeared.
    #[serde(default)]
    pub required_message_ids: Vec<String>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AgentChatMetaPatch {
    pub title: Option<String>,
    pub pinned: Option<bool>,
    pub archived: Option<bool>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentChatSummary {
    pub id: String,
    pub root: String,
    pub title: String,
    pub provider: String,
    pub model: String,
    pub updated_at: f64,
    pub message_count: usize,
    pub pinned: bool,
    pub archived: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub task: Option<TaskInfo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hit: Option<HistoryHit>,
}

impl AgentChatSummary {
    fn is_blank(&self) -> bool {
        self.message_count == 0 && self.title.trim().is_empty()
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentChatListPage {
    pub chats: Vec<AgentChatSummary>,
    pub next_offset: Option<usize>,
    pub total: usize,
}

#[derive(Clone, Copy, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct HistoryWindow {
    pub offset: usize,
    pub limit: usize,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct HistoryListRequest {
    pub query: Option<String>,
    pub filter: Option<HistoryFilter>,
    pub pending: Option<HistoryWindow>,
    pub archived: Option<HistoryWindow>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentChatListResult {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pending: Option<AgentChatListPage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub archived: Option<AgentChatListPage>,
    /// Unfiltered unarchived chats in this project, used to gate bulk deletion.
    pub pending_total: usize,
}

fn chat_list_page(chats: Vec<AgentChatSummary>, offset: usize, limit: usize) -> AgentChatListPage {
    let limit = limit.clamp(1, 50);
    let total = chats.len();
    let next_offset = (offset.saturating_add(limit) < total).then_some(offset.saturating_add(limit));
    let chats = chats.into_iter().skip(offset).take(limit).collect();
    AgentChatListPage { chats, next_offset, total }
}

// List only metadata: skip message values without allocating transcripts for any project.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChatListRecord {
    root: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    provider: String,
    #[serde(default)]
    model: String,
    #[serde(default)]
    updated_at: f64,
    #[serde(default)]
    pinned: bool,
    #[serde(default)]
    archived: bool,
    #[serde(deserialize_with = "count_messages")]
    messages: usize,
}

fn count_messages<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<usize, D::Error> {
    struct Counter;
    impl<'de> serde::de::Visitor<'de> for Counter {
        type Value = usize;
        fn expecting(&self, formatter: &mut std::fmt::Formatter) -> std::fmt::Result {
            formatter.write_str("an array of chat messages")
        }
        fn visit_seq<A: serde::de::SeqAccess<'de>>(self, mut seq: A) -> Result<usize, A::Error> {
            let mut count = 0;
            while seq.next_element::<serde::de::IgnoredAny>()?.is_some() { count += 1; }
            Ok(count)
        }
    }
    deserializer.deserialize_seq(Counter)
}

fn read_summary(path: &Path) -> AppResult<Option<AgentChatSummary>> {
    let lock = document_lock(path);
    let _guard = lock.lock();
    read_summary_unlocked(path)
}

fn read_summary_unlocked(path: &Path) -> AppResult<Option<AgentChatSummary>> {
    let file = match std::fs::File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    };
    if file.metadata()?.len() > MAX_CHAT_BYTES as u64 { return Ok(None); }
    let mut reader = std::io::BufReader::new(file);
    let index = match Index::from_reader(&mut reader) {
        Ok(index) => index,
        Err(e) if e.code == "agent.invalidChat" => return Ok(None),
        Err(e) => return Err(e),
    };
    let record: ChatListRecord = if let Some(index) = index {
        let count = index.count();
        let mut header = index.header;
        header.insert("messages".into(), Value::Array(Vec::new()));
        let Ok(mut record) = serde_json::from_value::<ChatListRecord>(Value::Object(header)) else { return Ok(None); };
        record.messages = count;
        record
    } else {
        match serde_json::from_reader(reader) {
            Ok(record) => record,
            Err(_) => return Ok(None), // Preserve corrupt files; one bad record must not hide the rest.
        }
    };
    let Some(id) = path.file_stem().and_then(|id| id.to_str()).filter(|id| valid_id(id)) else { return Ok(None); };
    Ok(Some(AgentChatSummary { id: id.into(), root: record.root, title: record.title,
        provider: record.provider, model: record.model, updated_at: record.updated_at,
        message_count: record.messages, pinned: record.pinned, archived: record.archived,
        task: None, hit: None }))
}

#[derive(Clone, Debug, Default)]
struct ChatDocument {
    header: AgentChatRecord,
    messages: Vec<Value>,
}

fn agent_dir(app: &AppHandle) -> AppResult<PathBuf> {
    let base = app
        .path()
        .app_config_dir()
        .map_err(|e| AppError::p("config.noDir", [("error", e.to_string())]))?;
    let dir = base.join("agent");
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

/// Ids become file names: reject anything that could climb out of the chat directory.
pub fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id.bytes().next().is_some_and(|b| b.is_ascii_alphanumeric())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn chat_path(app: &AppHandle, id: &str) -> AppResult<PathBuf> {
    if !valid_id(id) {
        return Err(AppError::c("agent.invalidId"));
    }
    let dir = agent_dir(app)?.join("chats");
    std::fs::create_dir_all(&dir)?;
    Ok(dir.join(format!("{id}.json")))
}

fn message_id(message: &Value) -> Option<&str> {
    message.get("id").and_then(Value::as_str)
}

fn parse_document(bytes: &[u8]) -> Option<ChatDocument> {
    let mut root: AgentChatRecord = serde_json::from_slice(bytes).ok()?;
    let Value::Array(messages) = root.remove("messages")? else { return None };
    Some(ChatDocument {
        header: root,
        messages,
    })
}

fn serialize_document(document: &ChatDocument) -> AppResult<Vec<u8>> {
    #[derive(Serialize)]
    struct Record<'a> {
        #[serde(flatten)]
        header: &'a AgentChatRecord,
        messages: &'a [Value],
    }
    serde_json::to_vec(&Record { header: &document.header, messages: &document.messages })
        .map_err(|e| AppError::p("config.serializeFailed", [("error", e.to_string())]))
}

fn page_document(document: &ChatDocument, start: usize, limit: usize) -> AgentChatPage {
    page_range(
        document,
        start,
        start.saturating_add(limit.clamp(1, MAX_PAGE_LIMIT)),
        false,
    )
}

/// Bound count and serialized bytes. A single oversized record stands alone.
fn page_range(document: &ChatDocument, start: usize, end: usize, backwards: bool) -> AgentChatPage {
    let total = document.messages.len();
    let mut start = start.min(total);
    let mut end = end.min(total).max(start);
    let mut bytes = 2usize;
    let mut accepted = 0usize;
    let indices: Box<dyn Iterator<Item = usize>> = if backwards {
        Box::new((start..end).rev())
    } else {
        Box::new(start..end)
    };
    for index in indices {
        let size = serde_json::to_vec(&document.messages[index]).map_or(0, |v| v.len());
        let next = bytes
            .saturating_add(size)
            .saturating_add(usize::from(accepted > 0));
        if accepted > 0 && next > RECENT_TEXT_BUDGET {
            break;
        }
        bytes = next;
        accepted += 1;
    }
    if backwards {
        start = end - accepted;
    } else {
        end = start + accepted;
    }
    let pending_message_id = document
        .messages
        .iter()
        .find(|message| {
            find_pending_question(std::slice::from_ref(*message))
        })
        .or_else(|| document.messages.iter().find(|message| find_unhandled_plan_action(std::slice::from_ref(*message))))
        .and_then(message_id)
        .map(str::to_string);
    AgentChatPage {
        header: document.header.clone(),
        messages: document.messages[start..end].to_vec(),
        has_earlier: start > 0,
        has_later: end < total,
        total,
        has_pending_question: find_pending_question(&document.messages),
        pending_message_id,
        has_unhandled_plan_action: find_unhandled_plan_action(&document.messages),
    }
}

fn recent_page(document: &ChatDocument, requested: usize) -> AgentChatPage {
    let limit = if requested == 0 {
        DEFAULT_PAGE_LIMIT
    } else {
        requested.clamp(1, MAX_PAGE_LIMIT)
    };
    page_range(
        document,
        document.messages.len().saturating_sub(limit),
        document.messages.len(),
        true,
    )
}

fn cursor_page(
    document: &ChatDocument,
    before: Option<&str>,
    after: Option<&str>,
    limit: usize,
) -> AppResult<AgentChatPage> {
    if before.is_some() && after.is_some() {
        return Err(AppError::c("agent.invalidId"));
    }
    let limit = if limit == 0 {
        DEFAULT_PAGE_LIMIT
    } else {
        limit.clamp(1, MAX_PAGE_LIMIT)
    };
    if let Some(cursor) = before.or(after) {
        let index = document
            .messages
            .iter()
            .position(|m| message_id(m) == Some(cursor))
            .ok_or_else(|| AppError::c("agent.invalidId"))?;
        return Ok(if before.is_some() {
            page_range(document, index.saturating_sub(limit), index, true)
        } else {
            page_document(document, index + 1, limit)
        });
    }
    Ok(recent_page(document, limit))
}

fn read_legacy(path: &Path) -> AppResult<Option<ChatDocument>> {
    if path.metadata().is_ok_and(|m| m.len() > MAX_CHAT_BYTES as u64) {
        return Err(AppError::c("agent.invalidChat"));
    }
    match std::fs::read(path) {
        Ok(bytes) => parse_document(&bytes)
            .map(Some)
            .ok_or_else(|| AppError::c("agent.invalidChat")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

fn write_document(path: &Path, document: &ChatDocument) -> AppResult<()> {
    let bytes = serialize_document(document)?;
    if bytes.len() > MAX_CHAT_BYTES && !document.messages.is_empty() {
        let mut index = Index::default();
        index.header = document.header.clone();
        index.append(path, &document.messages)?;
        return index.publish(path);
    }
    if bytes.len() > MAX_CHAT_BYTES {
        return Err(AppError::c("agent.chatTooLarge"));
    }
    paths::write_atomic(path, &bytes)?;
    Ok(())
}

fn find_pending_question(messages: &[Value]) -> bool {
    for message in messages.iter().rev() {
        if message.get("role").and_then(Value::as_str) != Some("assistant") {
            continue;
        }
        let Some(items) = message.get("items").and_then(Value::as_array) else {
            continue;
        };
        for item in items.iter().rev() {
            if item.get("type").and_then(Value::as_str) != Some("question") {
                continue;
            }
            // New streamed questions are persisted before the turn's final event. They become
            // actionable only after the frontend marks them complete; missing metadata is kept
            // compatible with older transcripts.
            if item.get("complete").and_then(Value::as_bool) == Some(false) {
                continue;
            }
            let answer = item
                .get("answer")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .trim();
            if answer.is_empty() {
                return true;
            }
        }
    }
    false
}

fn find_unhandled_plan_action(messages: &[Value]) -> bool {
    messages.iter().rev().any(|message| {
        message
            .get("items")
            .and_then(Value::as_array)
            .is_some_and(|items| {
                items.iter().any(|item| {
                    item.get("type").and_then(Value::as_str) == Some("plan")
                        && (item.get("resolved").and_then(Value::as_bool) != Some(true)
                            || item.get("actionState").and_then(Value::as_str) == Some("launching"))
                })
            })
    })
}

fn apply_document(mut document: ChatDocument, patch: AgentChatPatch) -> Option<ChatDocument> {
    document.header.extend(
        patch
            .header
            .into_iter()
            .filter(|(key, _)| key != "messages"),
    );
    let removed: HashSet<&str> = patch
        .remove_message_ids
        .iter()
        .map(String::as_str)
        .collect();
    if !removed.is_empty() {
        document
            .messages
            .retain(|message| message_id(message).is_none_or(|id| !removed.contains(id)));
    }
    let mut positions: HashMap<String, usize> = document
        .messages
        .iter()
        .enumerate()
        .filter_map(|(index, message)| message_id(message).map(|id| (id.to_string(), index)))
        .collect();
    if patch.required_message_ids.iter().any(|id| !positions.contains_key(id)) {
        return None;
    }
    for message in patch.upserts {
        let Some(id) = message_id(&message).map(str::to_string) else {
            continue;
        };
        if let Some(index) = positions.get(&id).copied() {
            if let (Some(existing), Value::Object(update)) =
                (document.messages[index].as_object_mut(), message)
            {
                existing.extend(update);
            }
        } else {
            positions.insert(id, document.messages.len());
            document.messages.push(message);
        }
    }
    Some(document)
}

pub fn open_chat(
    app: &AppHandle,
    id: &str,
    recent_limit: usize,
) -> AppResult<Option<AgentChatPage>> {
    let path = chat_path(app, id)?;
    read_page(&path, None, None, recent_limit, None)
}

pub fn open_project_chat(app: &AppHandle, id: &str, limit: usize, root: &str) -> AppResult<Option<AgentChatPage>> {
    read_page(&chat_path(app, id)?, None, None, limit, Some(root))
}

pub fn page_chat(
    app: &AppHandle,
    id: &str,
    before_id: Option<&str>,
    after_id: Option<&str>,
    limit: usize,
) -> AppResult<Option<AgentChatPage>> {
    read_page(&chat_path(app, id)?, before_id, after_id, limit, None)
}

fn read_page(path: &Path, before: Option<&str>, after: Option<&str>, limit: usize, root: Option<&str>) -> AppResult<Option<AgentChatPage>> {
    let lock = document_lock(path);
    let _guard = lock.lock();
    let check_root = |header: &AgentChatRecord| {
        if root.is_some() && header.get("root").and_then(Value::as_str) != root {
            return Err(AppError::c("agent.invalidId"));
        }
        Ok(())
    };
    if let Some(index) = Index::read(path)? {
        check_root(&index.header)?;
        return index.page(path, before, after, limit).map(Some);
    }
    if let Some(root) = root {
        let Some(summary) = read_summary_unlocked(path)? else { return Ok(None); };
        if summary.root != root { return Err(AppError::c("agent.invalidId")); }
    }
    let Some(document) = read_legacy(path)? else { return Ok(None); };
    check_root(&document.header)?;
    cursor_page(&document, before, after, limit).map(Some)
}

fn apply_path(path: &Path, patch: AgentChatPatch) -> AppResult<Option<AgentChatPage>> {
    let lock = document_lock(path);
    let _guard = lock.lock();
    if let Some(index) = Index::read(path)? { return index.apply(path, patch); }
    let existing = read_legacy(path)?.unwrap_or_default();
    let Some(document) = apply_document(existing, patch) else { return Ok(None); };
    write_document(path, &document)?;
    Ok(Some(recent_page(&document, DEFAULT_PAGE_LIMIT)))
}

pub fn apply_chat(app: &AppHandle, id: &str, patch: AgentChatPatch) -> AppResult<Option<AgentChatPage>> {
    let path = chat_path(app, id)?;
    apply_path(&path, patch)
}

/// Reset a chat in place while retaining its id, root, provider and unknown header fields.
///
/// This is intentionally separate from a partial message patch: a loaded page may not contain
/// the complete transcript, so removing only the visible message ids could resurrect older
/// history when the chat is reopened.
pub fn reset_chat(
    app: &AppHandle,
    id: &str,
    header: AgentChatRecord,
) -> AppResult<AgentChatPage> {
    let path = chat_path(app, id)?;
    let lock = document_lock(&path);
    let _guard = lock.lock();
    let mut document = match Index::read(&path)? {
        Some(index) => ChatDocument { header: index.header, messages: Vec::new() },
        None => read_legacy(&path)?.unwrap_or_default(),
    };
    document.header.extend(header.into_iter().filter(|(key, _)| key != "messages"));
    document.header.remove("taskCheckpoints");
    document.messages.clear();
    write_document(&path, &document)?;
    Index::default().cleanup(&path);
    Ok(recent_page(&document, DEFAULT_PAGE_LIMIT))
}

pub fn clone_chat(
    app: &AppHandle,
    from_id: &str,
    header: AgentChatRecord,
) -> AppResult<AgentChatPage> {
    let source_path = chat_path(app, from_id)?;
    let target_id = header
        .get("id")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::c("agent.invalidId"))?;
    let target_path = chat_path(app, target_id)?;
    if target_path == source_path {
        return Err(AppError::c("agent.invalidId"));
    }
    let (first, second) = if source_path < target_path { (&source_path, &target_path) } else { (&target_path, &source_path) };
    let first = document_lock(first);
    let second = document_lock(second);
    let _first = first.lock();
    let _second = second.lock();
    if target_path.exists() {
        return Err(AppError::c("agent.invalidId"));
    }
    if let Some(index) = Index::read(&source_path)? {
        let mut fork = Index::default();
        fork.header = cloned_chat_header(index.header.clone(), header);
        index.visit(&source_path, |mut messages| {
            detach_task_changes(&mut messages);
            fork.append(&target_path, &messages)
        })?;
        let page = fork.page(&target_path, None, None, 0)?;
        fork.publish(&target_path)?;
        return Ok(page);
    }
    let mut source = read_legacy(&source_path)?.ok_or_else(|| AppError::c("agent.invalidId"))?;
    detach_task_changes(&mut source.messages);
    let document = ChatDocument {
        header: cloned_chat_header(source.header, header),
        messages: source.messages,
    };
    write_document(&target_path, &document)?;
    Ok(recent_page(&document, DEFAULT_PAGE_LIMIT))
}

// A copied transcript is context. The source task remains the owner of its snapshots and review marks.
fn detach_task_changes(messages: &mut [Value]) {
    for message in messages {
        if let Some(record) = message.as_object_mut() {
            for field in ["changes", "changeWarning", "changeAcknowledged", "writePending"] {
                record.remove(field);
            }
        }
    }
}

fn cloned_chat_header(mut source: AgentChatRecord, overlay: AgentChatRecord) -> AgentChatRecord {
    source.extend(overlay.into_iter().filter(|(key, _)| key != "messages"));
    // A fork starts new work in the review list, even when its source is archived.
    source.remove("archived");
    source.remove("taskCheckpoints");
    source
}

/// Rename, pin or archive a chat without loading its transcript into the webview.
///
/// Only the header changes; messages and unknown fields survive, and `updatedAt` is untouched so a
/// rename does not reorder the list.
pub fn update_chat_meta(app: &AppHandle, id: &str, root: &str, patch: AgentChatMetaPatch) -> AppResult<()> {
    let path = chat_path(app, id)?;
    update_project_chat_meta(&path, root, patch)
}

fn update_project_chat_meta(path: &Path, root: &str, patch: AgentChatMetaPatch) -> AppResult<()> {
    let lock = document_lock(path);
    let _guard = lock.lock();
    let mut index = Index::read(path)?;
    let mut document = match &mut index {
        Some(index) => ChatDocument { header: std::mem::take(&mut index.header), messages: Vec::new() },
        None => read_legacy(path)?.ok_or_else(|| AppError::c("agent.invalidId"))?,
    };
    if document.header.get("root").and_then(Value::as_str) != Some(root) {
        return Err(AppError::c("agent.invalidId"));
    }
    if let Some(title) = patch.title {
        let title = title.trim();
        if title.is_empty() {
            return Err(AppError::c("agent.invalidTitle"));
        }
        document.header.insert(
            "title".into(),
            Value::String(title.chars().take(MAX_CHAT_TITLE_CHARS).collect()),
        );
    }
    if let Some(pinned) = patch.pinned {
        document.header.insert("pinned".into(), Value::Bool(pinned));
    }
    if let Some(archived) = patch.archived {
        document.header.insert("archived".into(), Value::Bool(archived));
    }
    if let Some(mut index) = index {
        index.header = document.header;
        return index.publish(path);
    }
    write_document(path, &document)
}

pub fn list_chats(app: &AppHandle, root: &str, request: HistoryListRequest) -> AppResult<AgentChatListResult> {
    let dir = agent_dir(app)?.join("chats");
    std::fs::create_dir_all(&dir)?;
    filtered_chats(&dir, root, request)
}

#[cfg(test)]
fn list_chats_in_dir(dir: &Path, root: &str, offset: usize, limit: usize, query: &str) -> AppResult<AgentChatListPage> {
    filtered_page_in_dir(dir, root, offset, limit, query, &HistoryFilter::default())
}

#[cfg(test)]
fn filtered_page_in_dir(
    dir: &Path,
    root: &str,
    offset: usize,
    limit: usize,
    query: &str,
    filter: &HistoryFilter,
) -> AppResult<AgentChatListPage> {
    let result = filtered_chats(dir, root, HistoryListRequest {
        query: Some(query.into()),
        filter: Some(filter.clone()),
        pending: Some(HistoryWindow { offset, limit }),
        ..Default::default()
    })?;
    Ok(result.pending.expect("pending page requested"))
}

fn filtered_chats(dir: &Path, root: &str, request: HistoryListRequest) -> AppResult<AgentChatListResult> {
    let filter = request.filter.unwrap_or_default();
    let query = request.query.as_deref().unwrap_or_default();
    let search = history::Search::new(query, &filter)?;
    let mut pending = Vec::new();
    let mut archived = Vec::new();
    let mut pending_total = 0;
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("json") || !entry.file_type()?.is_file() {
            continue;
        }
        let (summary, project_pending) = search.read(&path, root)?;
        if project_pending { pending_total += 1; }
        if let Some(summary) = summary {
            if summary.archived { archived.push(summary); } else { pending.push(summary); }
        }
    }
    let order = |a: &AgentChatSummary, b: &AgentChatSummary| {
        b.pinned
            .cmp(&a.pinned)
            .then_with(|| b.updated_at.total_cmp(&a.updated_at))
            .then_with(|| b.id.cmp(&a.id))
    };
    pending.sort_by(order);
    archived.sort_by(order);
    Ok(AgentChatListResult {
        pending: request.pending.map(|window| chat_list_page(pending, window.offset, window.limit)),
        archived: request.archived.map(|window| chat_list_page(archived, window.offset, window.limit)),
        pending_total,
    })
}

pub fn delete_chat(app: &AppHandle, id: &str, root: &str) -> AppResult<()> {
    let path = chat_path(app, id)?;
    delete_project_chat(&path, root)
}

/// Delete every unarchived chat owned by one project except chats protected by the caller or by a
/// registered turn. Protected and archived chats remain untouched so a bulk delete cannot remove
/// an open, running or deliberately kept conversation.
pub fn delete_all_chats(
    app: &AppHandle,
    root: &str,
    protected: &HashSet<String>,
) -> AppResult<Vec<String>> {
    let dir = agent_dir(app)?.join("chats");
    std::fs::create_dir_all(&dir)?;
    delete_project_chats_in_dir(&dir, root, protected)
}

fn delete_project_chats_in_dir(
    dir: &Path,
    root: &str,
    protected: &HashSet<String>,
) -> AppResult<Vec<String>> {
    let mut candidates = Vec::new();
    for entry in std::fs::read_dir(dir)? {
        let path = entry?.path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
            continue;
        }
        let Some(summary) = read_summary(&path)? else {
            continue;
        };
        if summary.root != root || summary.archived || summary.is_blank() || protected.contains(&summary.id) {
            continue;
        }
        candidates.push((summary.id, path));
    }
    candidates.sort_by(|a, b| a.0.cmp(&b.0));
    let mut deleted = Vec::new();
    for (id, path) in &candidates {
        if delete_unarchived_project_chat(path, root, protected)? {
            deleted.push(id.clone());
        }
    }
    Ok(deleted)
}

/// Recheck under the same document lock used by archive and metadata edits. A chat archived after
/// the directory scan must survive a bulk delete that is already in progress.
fn delete_unarchived_project_chat(
    path: &Path,
    root: &str,
    protected: &HashSet<String>,
) -> AppResult<bool> {
    let lock = document_lock(path);
    let _guard = lock.lock();
    match read_summary_unlocked(path)? {
        Some(summary) if summary.root == root
            && !summary.archived
            && !summary.is_blank()
            && !protected.contains(&summary.id) => {},
        None if !path.exists() => return Ok(false),
        Some(_) => return Ok(false),
        None => return Err(AppError::c("agent.invalidId")),
    }
    match std::fs::remove_file(path) {
        Ok(()) => { Index::default().cleanup(path); Ok(true) },
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error.into()),
    }
}

fn delete_project_chat(path: &Path, root: &str) -> AppResult<()> {
    let lock = document_lock(path);
    let _guard = lock.lock();
    // Validate and remove under the same document lock. Preserve corrupt/unverifiable records.
    match read_summary_unlocked(path)? {
        Some(summary) if summary.root == root => {},
        None if !path.exists() => return Ok(()),
        _ => return Err(AppError::c("agent.invalidId")),
    }
    match std::fs::remove_file(path) {
        Ok(()) => { Index::default().cleanup(path); Ok(()) },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.into()),
    }
}

fn project_tabs(root: &str, tabs: AgentTabs) -> AgentTabs {
    let mut seen = HashSet::new();
    let mut trimmed = AgentTabs {
        tabs: tabs.tabs.into_iter()
            .filter(|tab| tab.root == root && valid_id(&tab.id) && seen.insert(tab.id.clone()))
            .take(8)
            .collect(),
        active: tabs.active,
    };
    if trimmed.active.as_ref().is_some_and(|id| !trimmed.tabs.iter().any(|tab| &tab.id == id)) {
        trimmed.active = None;
    }
    trimmed
}

pub fn save_tabs(dir: &Path, root: &str, tabs: AgentTabs) -> AppResult<()> {
    if tabs.tabs.iter().any(|tab| tab.root != root || !valid_id(&tab.id)) {
        return Err(AppError::c("agent.invalidId"));
    }
    let text = serde_json::to_vec(&project_tabs(root, tabs))
        .map_err(|e| AppError::p("config.serializeFailed", [("error", e.to_string())]))?;
    std::fs::create_dir_all(dir)?;
    let path = dir.join("chats.json");
    let lock = document_lock(&path);
    let _guard = lock.lock();
    paths::write_atomic(&path, &text)?;
    Ok(())
}

pub fn load_tabs(app: &AppHandle, dir: &Path, root: &str) -> AppResult<AgentTabs> {
    let path = dir.join("chats.json");
    let lock = document_lock(&path);
    let _guard = lock.lock();
    // A deliberately empty project record supersedes its legacy tabs as well.
    let path = if path.try_exists()? { path } else { agent_dir(app)?.join("tabs.json") };
    if !path.try_exists()? { return Ok(AgentTabs::default()); }
    if path.metadata()?.len() > 256 * 1024 { return Err(AppError::c("config.invalidPath")); }
    let tabs: AgentTabs = serde_json::from_slice(&std::fs::read(path)?)
        .map_err(|_| AppError::c("config.invalidPath"))?;
    Ok(project_tabs(root, tabs))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn project_tabs_isolate_worktrees_and_clear_foreign_focus() {
        let tabs = AgentTabs {
            tabs: [("/repo", "one"), ("/repo", "one"), ("/repo-two", "two"), ("/repo", "../x")]
                .into_iter().map(|(root, id)| AgentTabRef { root: root.into(), id: id.into() }).collect(),
            active: Some("two".into()),
        };
        let first = project_tabs("/repo", tabs.clone());
        assert_eq!(first.tabs.len(), 1);
        assert_eq!(first.tabs[0].id, "one");
        assert_eq!(first.active, None);
        assert_eq!(project_tabs("/repo-two", tabs).active.as_deref(), Some("two"));
    }

    fn message(id: &str, role: &str, text: &str) -> Value {
        json!({ "id": id, "role": role, "at": 1, "text": text })
    }

    #[test]
    fn history_list_pages_fifteen_summaries_and_reports_filtered_total() {
        for total in [0, 15, 16, 30, 31] {
            let summaries: Vec<AgentChatSummary> = (0..total).map(|index| AgentChatSummary {
                id: format!("chat-{index}"), root: "/tmp/project".into(), title: String::new(),
                provider: "codex".into(), model: String::new(), updated_at: index as f64,
                message_count: 0, pinned: false, archived: false, task: None, hit: None,
            }).collect();
            for offset in [0, 15, 30] {
                let page = chat_list_page(summaries.clone(), offset, 15);
                assert_eq!(page.total, total);
                assert_eq!(page.chats.len(), total.saturating_sub(offset).min(15));
                assert_eq!(page.next_offset, (offset + 15 < total).then_some(offset + 15));
            }
        }
    }

    #[test]
    fn history_search_filters_all_project_summaries_before_sorting_and_paging() {
        let dir = std::env::temp_dir().join(format!(
            "tide-chat-history-{}-{}", std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).expect("clock").as_nanos()
        ));
        std::fs::create_dir_all(&dir).expect("temp dir");
        for index in 0..31 {
            let mut doc = document();
            doc.header.insert("root".into(), json!("/tmp/project"));
            doc.header.insert("title".into(), json!(format!("NeEdLe {index}")));
            doc.header.insert("updatedAt".into(), json!(index));
            doc.messages = vec![message("m1", "user", "body-only keyword")];
            write_document(&dir.join(format!("chat-{index}.json")), &doc).expect("seed");
        }
        let mut other = document();
        other.header.insert("root".into(), json!("/other/project"));
        other.header.insert("title".into(), json!("Needle"));
        other.messages = vec![message("other", "user", "body-only keyword")];
        write_document(&dir.join("other.json"), &other).expect("other project");
        std::fs::write(dir.join("corrupt.json"), b"invalid json").expect("corrupt seed");

        let first = list_chats_in_dir(&dir, "/tmp/project", 0, 15, "  NEEDLE  ").expect("search first");
        assert_eq!(first.total, 31);
        assert_eq!(first.chats.len(), 15);
        assert_eq!(first.chats[0].id, "chat-30");
        let second = list_chats_in_dir(&dir, "/tmp/project", 15, 15, "needle").expect("search second");
        assert_eq!(second.chats.len(), 15);
        assert_eq!(second.chats[0].id, "chat-15");
        assert_eq!(second.next_offset, Some(30));
        let last = list_chats_in_dir(&dir, "/tmp/project", 30, 15, "needle").expect("search last");
        assert_eq!(last.chats.len(), 1);
        assert_eq!(last.next_offset, None);

        let id = list_chats_in_dir(&dir, "/tmp/project", 0, 15, "CHAT-30").expect("id excluded");
        assert_eq!(id.total, 0);
        assert!(id.chats.is_empty());
        assert_eq!(list_chats_in_dir(&dir, "/tmp/project", 0, 15, "body-only").expect("body excluded").total, 0);
        let filter: HistoryFilter = serde_json::from_value(json!({
            "body": true, "task": "idle", "live": { "chat-30": true }
        })).expect("filter");
        let hits = filtered_page_in_dir(&dir, "/tmp/project", 15, 15, "BODY-only", &filter).expect("hits");
        assert_eq!(hits.total, 30);
        assert_eq!(hits.chats[0].id, "chat-14");
        assert_eq!(hits.chats[0].hit.as_ref().unwrap().message_id, "m1");
        assert_eq!(hits.chats[0].task.as_ref().unwrap().stage, "idle");
        assert_eq!(hits.next_offset, None);
        assert_eq!(filtered_page_in_dir(&dir, "/tmp/project", 0, 15, "needle", &filter).unwrap().total, 0);
        assert_eq!(list_chats_in_dir(&dir, "/tmp/project", 0, 15, "codex").expect("provider excluded").total, 0);
        assert_eq!(list_chats_in_dir(&dir, "/tmp/project", 0, 15, "   ").expect("empty search").total, 31);

        let mut unicode = document();
        unicode.header.insert("root".into(), json!("/tmp/project"));
        unicode.header.insert("title".into(), json!("修复登录 [literal].*"));
        write_document(&dir.join("unicode.json"), &unicode).expect("unicode seed");
        assert_eq!(list_chats_in_dir(&dir, "/tmp/project", 0, 15, "登录").expect("unicode search").total, 1);
        assert_eq!(list_chats_in_dir(&dir, "/tmp/project", 0, 15, "[literal].*").expect("literal search").total, 1);
        assert_eq!(list_chats_in_dir(&dir, "/tmp/project", 0, 15, "unmatched").expect("empty result").total, 0);
        assert!(dir.join("corrupt.json").exists());
        std::fs::remove_dir_all(dir).expect("cleanup");
    }

    fn document() -> ChatDocument {
        ChatDocument {
            header: serde_json::from_value(json!({
                "v": 1,
                "id": "chat-1",
                "root": "/tmp/project",
                "title": "Test",
                "provider": "codex",
                "model": "gpt",
                "unknownHeader": true
            }))
            .expect("header"),
            messages: vec![
                message("m1", "user", "one"),
                message("m2", "assistant", "two"),
                message("m3", "user", "three"),
            ],
        }
    }

    #[test]
    fn ids_cannot_escape_the_chat_directory() {
        assert!(valid_id("chat-1750000000-ab12"));
        assert!(valid_id("a"));
        assert!(!valid_id(""));
        assert!(!valid_id("../x"));
        assert!(!valid_id("a/b"));
        assert!(!valid_id(".hidden"));
        assert!(!valid_id(&"x".repeat(65)));
    }

    #[test]
    fn deletion_checks_the_project_and_preserves_unverifiable_files() {
        let dir = std::env::temp_dir().join(format!(
            "tide-chat-delete-{}-{}", std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).expect("clock").as_nanos()
        ));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let path = dir.join("chat-1.json");
        write_document(&path, &document()).expect("seed");
        let original = std::fs::read(&path).expect("original");
        assert!(delete_project_chat(&path, "/other/project").is_err());
        assert_eq!(std::fs::read(&path).expect("preserved"), original);
        delete_project_chat(&path, "/tmp/project").expect("delete owned chat");
        assert!(!path.exists());
        delete_project_chat(&path, "/tmp/project").expect("already deleted");

        std::fs::write(&path, b"invalid json").expect("corrupt record");
        assert!(delete_project_chat(&path, "/tmp/project").is_err());
        assert_eq!(std::fs::read(&path).expect("preserved corrupt record"), b"invalid json");
        std::fs::remove_dir_all(dir).expect("cleanup");
    }

    #[test]
    fn bulk_deletion_is_project_scoped_and_preserves_protected_chats() {
        let dir = std::env::temp_dir().join(format!(
            "tide-chat-delete-all-{}-{}", std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).expect("clock").as_nanos()
        ));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let mut blank = document();
        blank.header.insert("id".into(), json!("chat-blank"));
        blank.header.insert("title".into(), json!(""));
        blank.messages.clear();
        let blank_path = dir.join("chat-blank.json");
        write_document(&blank_path, &blank).expect("blank seed");
        let mut open = document();
        open.header.insert("id".into(), json!("chat-open"));
        let open_path = dir.join("chat-open.json");
        write_document(&open_path, &open).expect("open seed");
        let mut active = document();
        active.header.insert("id".into(), json!("chat-active"));
        let active_path = dir.join("chat-active.json");
        write_document(&active_path, &active).expect("active seed");
        let mut closed = document();
        closed.header.insert("id".into(), json!("chat-closed"));
        let closed_path = dir.join("chat-closed.json");
        write_document(&closed_path, &closed).expect("closed seed");
        let mut archived = document();
        archived.header.insert("id".into(), json!("chat-archived"));
        archived.header.insert("archived".into(), json!(true));
        let archived_path = dir.join("chat-archived.json");
        write_document(&archived_path, &archived).expect("archived seed");
        let mut other = document();
        other.header.insert("id".into(), json!("chat-other"));
        other.header.insert("root".into(), json!("/other/project"));
        let other_path = dir.join("chat-other.json");
        write_document(&other_path, &other).expect("other seed");
        let corrupt = dir.join("chat-corrupt.json");
        std::fs::write(&corrupt, b"invalid json").expect("corrupt seed");

        let mut protected = HashSet::new();
        protected.insert("chat-open".to_string());
        protected.insert("chat-active".to_string());
        assert_eq!(
            delete_project_chats_in_dir(&dir, "/tmp/project", &protected).expect("bulk delete"),
            vec!["chat-closed".to_string()]
        );
        assert!(!closed_path.exists());
        assert!(blank_path.exists());
        assert!(open_path.exists());
        assert!(active_path.exists());
        assert!(archived_path.exists());
        assert!(other_path.exists());
        assert!(corrupt.exists());
        assert!(delete_project_chats_in_dir(&dir, "/tmp/project", &protected)
            .expect("repeat bulk delete")
            .is_empty());
        std::fs::remove_dir_all(dir).expect("cleanup");
    }

    #[test]
    fn pinned_chats_sort_before_newer_unpinned_chats() {
        let dir = std::env::temp_dir().join(format!(
            "tide-chat-pinned-{}-{}", std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).expect("clock").as_nanos()
        ));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let mut pinned = document();
        pinned.header.insert("id".into(), json!("chat-pinned"));
        pinned.header.insert("updatedAt".into(), json!(1));
        pinned.header.insert("pinned".into(), json!(true));
        let mut recent = document();
        recent.header.insert("id".into(), json!("chat-recent"));
        recent.header.insert("updatedAt".into(), json!(2));
        write_document(&dir.join("chat-pinned.json"), &pinned).expect("pinned seed");
        write_document(&dir.join("chat-recent.json"), &recent).expect("recent seed");
        let page = list_chats_in_dir(&dir, "/tmp/project", 0, 50, "").expect("list");
        assert_eq!(page.chats[0].id, "chat-pinned");
        assert!(page.chats[0].pinned);
        assert!(!page.chats[0].archived);
        assert_eq!(page.chats[1].id, "chat-recent");
        assert!(!page.chats[1].pinned);
        std::fs::remove_dir_all(dir).expect("cleanup");
    }

    #[test]
    fn archive_groups_page_and_filter_independently() {
        let dir = std::env::temp_dir().join(format!(
            "tide-chat-archive-list-{}-{}", std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).expect("clock").as_nanos()
        ));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let blank_path = dir.join("blank.json");
        let mut blank = document();
        blank.header.insert("id".into(), json!("blank"));
        blank.header.insert("title".into(), json!(""));
        blank.messages.clear();
        write_document(&blank_path, &blank).expect("blank seed");
        for (id, title, updated_at, pinned, archived) in [
            ("pending-pin", "Pending Needle", 1, true, false),
            ("pending-new", "Pending Other", 3, false, false),
            ("archived-pin", "Archived Needle", 2, true, true),
            ("archived-new", "Archived Other", 4, false, true),
        ] {
            let mut doc = document();
            doc.header.insert("id".into(), json!(id));
            doc.header.insert("title".into(), json!(title));
            doc.header.insert("updatedAt".into(), json!(updated_at));
            doc.header.insert("pinned".into(), json!(pinned));
            doc.header.insert("archived".into(), json!(archived));
            write_document(&dir.join(format!("{id}.json")), &doc).expect("seed");
        }
        let result = filtered_chats(&dir, "/tmp/project", HistoryListRequest {
            pending: Some(HistoryWindow { offset: 0, limit: 1 }),
            archived: Some(HistoryWindow { offset: 0, limit: 1 }),
            ..Default::default()
        }).expect("grouped list");
        let pending = result.pending.expect("pending");
        let archived = result.archived.expect("archived");
        assert_eq!(result.pending_total, 2);
        assert_eq!((pending.total, pending.next_offset), (2, Some(1)));
        assert_eq!(pending.chats[0].id, "pending-pin");
        assert_eq!((archived.total, archived.next_offset), (2, Some(1)));
        assert_eq!(archived.chats[0].id, "archived-pin");
        assert!(archived.chats[0].archived);

        let searched = filtered_chats(&dir, "/tmp/project", HistoryListRequest {
            query: Some("needle".into()),
            pending: Some(HistoryWindow { offset: 0, limit: 10 }),
            archived: Some(HistoryWindow { offset: 0, limit: 10 }),
            ..Default::default()
        }).expect("filtered groups");
        assert_eq!(searched.pending_total, 2);
        assert_eq!(searched.pending.expect("pending search").chats[0].id, "pending-pin");
        assert_eq!(searched.archived.expect("archived search").chats[0].id, "archived-pin");

        blank.messages.push(message("first", "user", "hello"));
        write_document(&blank_path, &blank).expect("first message");
        let page = list_chats_in_dir(&dir, "/tmp/project", 0, 10, "").expect("after first message");
        assert_eq!(page.total, 3);
        assert!(page.chats.iter().any(|row| row.id == "blank"));

        blank.messages.clear();
        blank.header.insert("title".into(), json!("Named chat"));
        write_document(&blank_path, &blank).expect("renamed chat");
        assert_eq!(list_chats_in_dir(&dir, "/tmp/project", 0, 10, "Named").expect("named").total, 1);
        std::fs::remove_dir_all(dir).expect("cleanup");
    }

    #[test]
    fn meta_patch_renames_pins_and_archives_without_touching_messages_or_unknown_fields() {
        let dir = std::env::temp_dir().join(format!(
            "tide-chat-meta-{}-{}", std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).expect("clock").as_nanos()
        ));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let path = dir.join("chat-1.json");
        let mut seeded = document();
        seeded.header.insert("updatedAt".into(), json!(7));
        write_document(&path, &seeded).expect("seed");
        let original = std::fs::read(&path).expect("original");

        assert!(update_project_chat_meta(&path, "/other/project", AgentChatMetaPatch {
            title: Some("Other".into()), pinned: None, archived: None,
        }).is_err());
        assert_eq!(std::fs::read(&path).expect("preserved"), original);
        assert!(update_project_chat_meta(&path, "/tmp/project", AgentChatMetaPatch {
            title: Some("   ".into()), pinned: None, archived: None,
        }).is_err());
        assert_eq!(std::fs::read(&path).expect("preserved empty title"), original);

        update_project_chat_meta(&path, "/tmp/project", AgentChatMetaPatch {
            title: Some("  Renamed chat  ".into()), pinned: Some(true), archived: Some(true),
        }).expect("update meta");
        let doc = read_legacy(&path).expect("read").expect("document");
        assert_eq!(doc.header["title"], "Renamed chat");
        assert_eq!(doc.header["pinned"], true);
        assert_eq!(doc.header["archived"], true);
        assert_eq!(doc.header["unknownHeader"], true);
        assert_eq!(doc.header["updatedAt"], 7);
        assert_eq!(doc.messages.len(), 3);
        assert_eq!(message_id(&doc.messages[0]), Some("m1"));

        std::fs::write(&path, b"invalid json").expect("corrupt record");
        assert!(update_project_chat_meta(&path, "/tmp/project", AgentChatMetaPatch {
            title: Some("No".into()), pinned: None, archived: None,
        }).is_err());
        assert_eq!(std::fs::read(&path).expect("preserved corrupt"), b"invalid json");
        std::fs::remove_dir_all(dir).expect("cleanup");
    }

    #[test]
    fn fork_header_drops_archive_but_keeps_unknown_fields() {
        let source: AgentChatRecord = serde_json::from_value(json!({
            "id": "source", "root": "/tmp/project", "archived": true, "future": 7,
            "taskCheckpoints": [{"name": "base"}]
        })).expect("source header");
        let overlay: AgentChatRecord = serde_json::from_value(json!({
            "id": "fork", "pinned": false
        })).expect("overlay header");
        let header = cloned_chat_header(source, overlay);
        assert_eq!(header["id"], "fork");
        assert_eq!(header["future"], 7);
        assert!(!header.contains_key("archived"));
        assert!(!header.contains_key("taskCheckpoints"));
        let mut rows = [json!({"id":"a", "text":"answer", "changes":{}, "changeWarning":"overlap",
            "changeAcknowledged":true, "writePending":true})];
        detach_task_changes(&mut rows);
        assert_eq!(rows[0], json!({"id":"a", "text":"answer"}));
    }

    #[test]
    fn parses_legacy_whole_file_chat() {
        let bytes = serde_json::to_vec(&json!({
            "v": 1,
            "id": "chat-1",
            "root": "/tmp/project",
            "messages": [message("m1", "user", "one")],
            "futureField": { "kept": true }
        }))
        .expect("json");
        let parsed = parse_document(&bytes).expect("legacy chat");
        assert_eq!(parsed.messages.len(), 1);
        assert_eq!(parsed.header["futureField"]["kept"], true);
        assert!(!parsed.header.contains_key("messages"));
    }

    #[test]
    fn page_keeps_order_and_reports_both_directions() {
        let page = page_document(&document(), 1, 1);
        assert_eq!(message_id(&page.messages[0]), Some("m2"));
        assert!(page.has_earlier);
        assert!(page.has_later);
        assert_eq!(page.total, 3);
    }

    #[test]
    fn before_and_after_pages_are_exclusive() {
        let doc = document();
        for limit in [1, 80, 500] {
            let before = cursor_page(&doc, Some("m2"), None, limit).expect("before");
            assert_eq!(before.messages.len(), 1);
            assert_eq!(message_id(&before.messages[0]), Some("m1"));
            let after = cursor_page(&doc, None, Some("m2"), limit).expect("after");
            assert_eq!(after.messages.len(), 1);
            assert_eq!(message_id(&after.messages[0]), Some("m3"));
        }
        assert!(cursor_page(&doc, Some("m1"), None, 80)
            .expect("first")
            .messages
            .is_empty());
        assert!(cursor_page(&doc, None, Some("m3"), 80)
            .expect("last")
            .messages
            .is_empty());
        assert!(cursor_page(&doc, Some("missing"), None, 80).is_err());
        assert!(cursor_page(&doc, Some("m2"), Some("m1"), 80).is_err());
    }

    #[test]
    fn pages_obey_byte_budget_in_both_directions_and_allow_one_large_record() {
        let mut doc = document();
        doc.messages = (0..90)
            .map(|i| message(&format!("m{i}"), "user", &"x".repeat(100_000)))
            .collect();
        for page in [
            recent_page(&doc, 80),
            cursor_page(&doc, Some("m80"), None, 80).expect("before"),
            cursor_page(&doc, None, Some("m0"), 80).expect("after"),
        ] {
            assert_eq!(page.messages.len(), 5);
            assert!(serde_json::to_vec(&page.messages).expect("bytes").len() <= RECENT_TEXT_BUDGET);
        }
        doc.messages.push(message(
            "large",
            "assistant",
            &"x".repeat(RECENT_TEXT_BUDGET + 1),
        ));
        let page = recent_page(&doc, 80);
        assert_eq!(page.messages.len(), 1);
        assert_eq!(message_id(&page.messages[0]), Some("large"));
        doc.messages = (0..100)
            .map(|i| message(&format!("m{i}"), "user", "small"))
            .collect();
        assert_eq!(recent_page(&doc, 0).messages.len(), 80);
    }

    #[test]
    fn partial_header_and_message_updates_preserve_unknown_fields() {
        let mut doc = document();
        doc.messages[0]["futureMessage"] = json!({"keep": true});
        let patch = serde_json::from_value(json!({"header": {"title": "changed"},
            "upserts": [{"id": "m1", "text": "new"}]}))
        .expect("patch");
        let result = apply_document(doc, patch).expect("apply");
        assert_eq!(result.header["unknownHeader"], true);
        assert_eq!(result.header["title"], "changed");
        assert_eq!(result.messages[0]["futureMessage"]["keep"], true);
        assert_eq!(result.messages[0]["role"], "user");
    }

    #[test]
    fn apply_upserts_by_id_without_reordering() {
        let patch: AgentChatPatch = serde_json::from_value(json!({
            "header": document().header,
            "upserts": [
                { "id": "m2", "role": "assistant", "at": 1, "text": "updated", "new": true },
                { "id": "m4", "role": "user", "at": 2, "text": "four" }
            ],
            "removeMessageIds": [],
            "requiredMessageIds": ["m1", "m3"]
        }))
        .expect("patch");
        let updated = apply_document(document(), patch).expect("apply");
        assert_eq!(updated.messages.len(), 4);
        assert_eq!(message_id(&updated.messages[1]), Some("m2"));
        assert_eq!(updated.messages[1]["text"], "updated");
        assert_eq!(updated.messages[1]["new"], true);
        assert_eq!(message_id(&updated.messages[3]), Some("m4"));
    }

    #[test]
    fn apply_removes_only_requested_messages_and_keeps_unloaded_history() {
        let patch: AgentChatPatch = serde_json::from_value(json!({
            "header": {},
            "upserts": [{ "id": "m1", "role": "user", "at": 1, "text": "edited" }],
            "removeMessageIds": ["m2"]
        }))
        .expect("patch");
        let updated = apply_document(document(), patch).expect("apply");
        assert_eq!(updated.messages.len(), 2);
        assert_eq!(message_id(&updated.messages[0]), Some("m1"));
        assert_eq!(updated.messages[0]["text"], "edited");
        assert_eq!(message_id(&updated.messages[1]), Some("m3"));
    }

    #[test]
    fn serializing_round_trips_unknown_fields() {
        let bytes = serialize_document(&document()).expect("serialize");
        let parsed = parse_document(&bytes).expect("parse");
        assert_eq!(parsed.header["unknownHeader"], true);
        assert_eq!(parsed.messages[1]["text"], "two");
    }

    #[test]
    fn context_snapshots_survive_partial_patches_serialization_and_paging() {
        let mut doc = document();
        let attachments = json!([{
            "id": "context-1", "kind": "terminal-selection", "sourceRoot": "/tmp/project",
            "capturedAt": 1, "label": "Terminal", "startupRel": "src", "text": "captured\nerror"
        }]);
        doc.messages[0]["attachments"] = attachments.clone();
        let patch: AgentChatPatch = serde_json::from_value(json!({
            "header": {}, "upserts": [{ "id": "m2", "role": "assistant", "at": 1, "text": "updated" }]
        })).expect("patch");
        let updated = apply_document(doc, patch).expect("partial patch");
        let parsed = parse_document(&serialize_document(&updated).expect("serialize")).expect("parse");
        let page = page_document(&parsed, 0, 1);
        assert_eq!(page.messages[0]["attachments"], attachments);
        assert_eq!(page.messages.len(), 1);
    }

    #[test]
    fn detects_pending_questions_across_full_history() {
        let mut doc = document();
        doc.messages.push(json!({
            "id": "m4",
            "role": "assistant",
            "at": 2,
            "items": [{ "id": "q1", "type": "question", "question": "Choose" }]
        }));
        assert!(find_pending_question(&doc.messages));
        doc.messages[3]["items"][0]["answer"] = json!("A");
        assert!(!find_pending_question(&doc.messages));
    }

    #[test]
    fn ignores_questions_until_the_streamed_turn_completes() {
        let mut doc = document();
        doc.messages.push(json!({
            "id": "partial",
            "role": "assistant",
            "at": 2,
            "items": [{ "id": "q1", "type": "question", "complete": false, "question": "Choose" }]
        }));
        assert!(!find_pending_question(&doc.messages));
        doc.messages[3]["items"][0]["complete"] = json!(true);
        assert!(find_pending_question(&doc.messages));
    }

    #[test]
    fn detects_unhandled_plan_cards() {
        let mut doc = document();
        doc.messages.push(json!({
            "id": "m4",
            "role": "assistant",
            "at": 2,
            "items": [{ "id": "plan-action:m4", "type": "plan", "text": "" }]
        }));
        assert!(find_unhandled_plan_action(&doc.messages));
        doc.messages[3]["items"][0]["resolved"] = json!(true);
        assert!(!find_unhandled_plan_action(&doc.messages));
    }

    #[test]
    fn questions_take_priority_and_interrupted_plan_actions_still_block() {
        let mut doc = document();
        doc.messages.push(json!({ "id": "plan", "role": "assistant", "items": [
            { "id": "choice", "type": "plan", "resolved": true, "actionState": "launching" }
        ] }));
        doc.messages.push(json!({ "id": "question", "role": "assistant", "items": [
            { "id": "q", "type": "question", "question": "Which?" }
        ] }));
        let page = recent_page(&doc, 1);
        assert!(page.has_unhandled_plan_action && page.has_pending_question);
        assert_eq!(page.pending_message_id.as_deref(), Some("question"));
    }

    #[test]
    fn atomic_write_replaces_complete_document() {
        let dir = std::env::temp_dir().join(format!(
            "tide-agent-store-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|duration| duration.as_nanos())
                .unwrap_or_default()
        ));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let path = dir.join("chat.json");
        write_document(&path, &document()).expect("first write");
        let mut next = document();
        next.messages.push(message("m4", "user", "four"));
        write_document(&path, &next).expect("second write");
        let bytes = std::fs::read(&path).expect("read");
        assert_eq!(parse_document(&bytes).expect("parse").messages.len(), 4);
        std::fs::remove_dir_all(dir).expect("cleanup");
    }
    #[test]
    fn long_chat_migrates_and_keeps_unloaded_history_across_edits() {
        let dir = std::env::temp_dir().join(format!(
            "tide-segments-{}-{}", std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).expect("clock").as_nanos()
        ));
        std::fs::create_dir(&dir).expect("directory");
        let path = dir.join("chat-1.json");
        let root = "/tmp/project";
        let mut doc = document();
        doc.messages[1]["items"] = json!([{"type": "question", "question": "pending"}]);
        doc.messages[0]["future"] = json!(true);
        write_document(&path, &doc).expect("legacy");
        let large = "x".repeat(MAX_CHAT_BYTES / 2);
        let patch = serde_json::from_value(json!({"upserts": [
            message("a", "user", &large), message("b", "assistant", &large),
            message("last", "user", "latest")
        ]})).expect("patch");
        let page = apply_path(&path, patch).expect("migration").expect("page");
        assert_eq!(page.total, 6);
        assert_eq!(page.messages.len(), 1);
        assert_eq!(page.pending_message_id.as_deref(), Some("m2"));
        assert_eq!(read_summary(&path).expect("summary").expect("row").message_count, 6);
        assert!(read_page(&path, None, None, 1, Some("/other")).is_err());
        let older = read_page(&path, Some("last"), None, 10, Some(root)).expect("back").expect("page");
        assert_eq!(older.messages.len(), 1);
        assert_eq!(message_id(&older.messages[0]), Some("b"));
        assert!(older.has_earlier && older.has_later);
        let newer = read_page(&path, None, Some("a"), 1, None).expect("forward").expect("page");
        assert_eq!(newer.messages, older.messages);

        let patch = serde_json::from_value(json!({
            "requiredMessageIds": ["b"], "removeMessageIds": ["m3"],
            "upserts": [{"id":"m1","text":"early keyword"}, message("end", "assistant", "done")]
        })).expect("patch");
        let page = apply_path(&path, patch).expect("edit").expect("page");
        assert_eq!(page.total, 6);
        assert_eq!(message_id(page.messages.last().expect("last")), Some("end"));
        let first = read_page(&path, Some("a"), None, 10, None).expect("early").expect("page");
        assert_eq!(first.messages[0]["future"], true);
        assert_eq!(first.header["unknownHeader"], true);
        let filter = serde_json::from_value(json!({"body": true, "task": "waiting"})).expect("filter");
        let hits = filtered_page_in_dir(&dir, root, 0, 15, "keyword", &filter).expect("search");
        assert_eq!(hits.chats[0].hit.as_ref().expect("hit").message_id, "m1");
        update_project_chat_meta(&path, root, AgentChatMetaPatch {
            pinned: Some(true), ..AgentChatMetaPatch::default()
        }).expect("pin");
        assert!(read_summary(&path).expect("summary").expect("row").pinned);
        let original = std::fs::read(&path).expect("index");
        let stale = serde_json::from_value(json!({"requiredMessageIds": ["m3"]})).expect("patch");
        assert!(apply_path(&path, stale).expect("stale").is_none());
        assert_eq!(std::fs::read(&path).expect("index"), original);
        // A failed commit after changing one batch cannot replace the published generation.
        let bad = serde_json::from_value(json!({
            "header": { "oversized": "x".repeat(MAX_CHAT_BYTES) },
            "upserts": [{"id":"m1", "text":"uncommitted"}]
        })).expect("patch");
        assert_eq!(apply_path(&path, bad).expect_err("index limit").code, "agent.chatTooLarge");
        assert_eq!(std::fs::read(&path).expect("preserved"), original);
        let restored = read_page(&path, Some("a"), None, 10, None).expect("read").expect("page");
        assert_eq!(restored.messages[0]["text"], "early keyword");
        delete_project_chat(&path, root).expect("delete");
        assert!(!path.with_extension("parts").exists());
        std::fs::remove_dir(dir).expect("cleanup");
    }

    #[test]
    fn concurrent_patches_keep_every_message_and_failed_writes_keep_original() {
        let dir = std::env::temp_dir().join(format!(
            "tide-chat-concurrent-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("clock")
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).expect("temp");
        let path = dir.join("chat.json");
        write_document(&path, &document()).expect("seed");
        std::thread::scope(|scope| {
            for i in 0..16 {
                let path = &path;
                scope.spawn(move || {
                    let patch = serde_json::from_value(
                        json!({"upserts": [message(&format!("new{i}"), "user", "test")]}),
                    )
                    .expect("patch");
                    apply_path(path, patch).expect("write").expect("full patch");
                });
            }
        });
        assert_eq!(
            read_legacy(&path)
                .expect("read")
                .expect("exists")
                .messages
                .len(),
            19
        );
        let original = std::fs::read(&path).expect("bytes");
        let delta = serde_json::from_value(json!({
            "requiredMessageIds": ["missing"], "header": {"title": "do not write"}
        })).expect("delta");
        assert!(apply_path(&path, delta).expect("missing base").is_none());
        assert_eq!(std::fs::read(&path).expect("preserved"), original);
        let patch = serde_json::from_value(
            json!({"upserts": [message("oversized", "user", &"x".repeat(MAX_CHAT_BYTES))]}),
        )
        .expect("patch");
        assert_eq!(apply_path(&path, patch).expect_err("message limit").code, "agent.messageTooLargeToSave");
        assert_eq!(std::fs::read(&path).expect("preserved"), original);
        // A directory at the target cannot be replaced by an atomic transcript write.
        let blocked = dir.join("blocked");
        std::fs::create_dir(&blocked).expect("directory");
        std::fs::write(blocked.join("keep"), b"original").expect("sentinel");
        assert!(write_document(&blocked, &document()).is_err());
        assert_eq!(
            std::fs::read(blocked.join("keep")).expect("sentinel"),
            b"original"
        );
        std::fs::write(&path, b"broken json").expect("corrupt");
        let patch =
            serde_json::from_value(json!({"header": {"title": "replacement"}})).expect("patch");
        assert!(apply_path(&path, patch).is_err());
        assert_eq!(std::fs::read(&path).expect("preserved"), b"broken json");
        std::fs::remove_dir_all(dir).expect("cleanup");
    }
}
