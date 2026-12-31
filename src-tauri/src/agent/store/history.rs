//! Explicit task or message searches. Ordinary title searches only stream headers.
use super::{
    document_lock, find_pending_question, find_unhandled_plan_action, message_id,
    read_legacy, Index, read_summary_unlocked, AgentChatSummary, AppResult, ChatDocument,
};
use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::rc::Rc;

const EXCERPT_CHARS: usize = 144;

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct HistoryFilter {
    body: bool,
    task: Option<String>,
    // Only live runs in the requesting window. True means awaiting an approval.
    live: HashMap<String, bool>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryHit {
    pub message_id: String,
    pub excerpt: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskInfo {
    pub stage: &'static str,
    pub files: usize,
    pub total_files: usize,
    pub truncated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message_id: Option<String>,
}

// Bound retained names separately from the batch being visited. Mirrors the normal
// agentSummaryChanges limit; repeated edits to one file consume only a single slot.
const MAX_TASK_FILES: usize = 3000;

#[derive(Clone)]
struct Reply {
    id: Rc<str>,
    duration_ms: Option<u64>,
    failed: bool,
    stopped: bool,
}

#[derive(Default)]
struct TaskScan {
    last: Option<Reply>,
    question: Option<Reply>,
    plan: Option<Reply>,
    // The slot order is the original file order, even after a rename. None means
    // there is no outstanding edit, including groups with only reverted history.
    by_path: HashMap<String, usize>,
    pending: Vec<Option<Rc<str>>>,
    retained: usize,
    attention: Option<Rc<str>>,
    truncated: bool,
    limited: bool,
}

impl TaskScan {
    fn visit(&mut self, messages: &[Value]) {
        for message in messages {
            if message["role"] != "assistant" {
                self.last = None;
                continue;
            }
            let one = std::slice::from_ref(message);
            let reply = Reply {
                id: Rc::from(message_id(message).filter(|id| id.len() <= 256).unwrap_or_default()),
                duration_ms: message["durationMs"].as_u64(),
                failed: message["completion"] == "failed",
                stopped: message["completion"] == "stopped",
            };
            if find_pending_question(one) { self.question = Some(reply.clone()); }
            if find_unhandled_plan_action(one) { self.plan = Some(reply.clone()); }
            // Notices leave the last completion and duration intact. An ordinary follow-up
            // or a read-only review cannot acknowledge earlier edits.
            let notice = message["completion"].is_null() && message["changes"].is_null()
                && message["text"].is_null() && message["items"].as_array().is_some_and(|items| {
                    !items.is_empty() && items.iter().all(|item| item["type"] == "notice")
                });
            if !notice { self.last = Some(reply.clone()); }
            let changes = &message["changes"];
            let active = changes["revertedAt"].is_null();
            let acknowledged = message["changeAcknowledged"] == true;
            let warning = !acknowledged && matches!(message["changeWarning"].as_str(), Some("overlap" | "unavailable"));
            let truncated = active && changes["truncated"] == true;
            let notes = active && changes["notes"].as_array()
                .is_some_and(|notes| notes.iter().any(|note| note["resolved"] == false));
            self.truncated |= truncated;
            if warning || (truncated && !acknowledged) || notes { self.attention = Some(reply.id.clone()); }
            if !self.limited && !self.files(changes, &reply.id, active) {
                self.limited = true;
                self.truncated = true;
                self.attention = Some(reply.id);
            }
        }
    }

    fn files(&mut self, changes: &Value, id: &Rc<str>, active: bool) -> bool {
        let Some(files) = changes["files"].as_array().filter(|files| !files.is_empty()) else { return true };
        if files.len() > MAX_TASK_FILES || ["revertedPaths", "reviewedPaths"].iter().any(|key| {
            changes[*key].as_array().is_some_and(|paths| paths.len() > MAX_TASK_FILES)
        }) {
            return false;
        }
        let paths = |key: &str| changes[key].as_array().into_iter().flatten()
            .filter_map(Value::as_str).collect::<HashSet<_>>();
        let reverted = paths("revertedPaths");
        let reviewed = paths("reviewedPaths");
        // Resolve every source before inserting destinations so a swap never
        // attributes both changes to the same file. Only names survive this batch.
        let mut moves = Vec::with_capacity(files.len());
        let mut seen = HashSet::new();
        for file in files {
            let Some(path) = file["path"].as_str().filter(|path| !path.is_empty()) else { continue };
            let source = file["oldPath"].as_str().filter(|old| !old.is_empty()).unwrap_or(path);
            if !seen.insert(source) { return false; }
            let undone = !active || reverted.contains(path);
            let destination = if undone { source } else { path };
            let existing = self.by_path.get(source).copied();
            if existing.is_none() && self.pending.len() >= MAX_TASK_FILES { return false; }
            let prior = existing.and_then(|slot| self.pending[slot].as_ref());
            let old_size = existing.map_or(0, |_| source.len() + prior.map_or(0, |p| p.len()));
            let target = if undone { prior } else { (!reviewed.contains(path)).then_some(id) };
            let retained = self.retained - old_size + destination.len() + target.map_or(0, |p| p.len());
            if retained > super::RECENT_TEXT_BUDGET { return false; }
            self.retained = retained;
            let slot = existing.unwrap_or(self.pending.len());
            let target = target.cloned();
            if existing.is_some() { self.pending[slot] = target; } else { self.pending.push(target); }
            moves.push((source, destination, slot));
        }
        for &(source, _, _) in &moves { self.by_path.remove(source); }
        for (_, destination, slot) in moves { self.by_path.insert(destination.to_owned(), slot); }
        true
    }

    fn finish(self, status: Option<&str>, live: Option<bool>) -> TaskInfo {
        let pending = self.question.as_ref().or(self.plan.as_ref());
        let last = self.last.as_ref();
        let files = self.pending.iter().flatten().count();
        let stage = if let Some(approval) = live {
            if approval { "waiting" } else { "running" }
        } else if pending.is_some() {
            "waiting"
        } else if status == Some("error") || last.is_some_and(|reply| reply.failed) {
            "failed"
        } else if matches!(status, Some("running" | "cancelled")) || last.is_some_and(|reply| reply.stopped) {
            "stopped"
        } else if files > 0 || self.attention.is_some() {
            "review"
        } else if last.is_some() {
            "completed"
        } else {
            "idle"
        };
        let target = if stage == "review" {
            self.pending.iter().rev().flatten().next().or(self.attention.as_ref())
        } else {
            pending.map(|reply| &reply.id)
        };
        TaskInfo {
            stage,
            files: if pending.is_some() { 0 } else { files },
            total_files: if pending.is_some() { 0 } else { self.pending.len() },
            truncated: pending.is_none() && self.truncated,
            duration_ms: pending.or(last).and_then(|reply| reply.duration_ms),
            message_id: target.filter(|id| !id.is_empty()).map(|id| id.to_string()),
        }
    }
}

pub(super) fn task_info(doc: &ChatDocument, live: Option<bool>) -> TaskInfo {
    let mut scan = TaskScan::default();
    if live.is_none() { scan.visit(&doc.messages); }
    scan.finish(doc.header.get("status").and_then(Value::as_str), live)
}

fn body_hit(doc: &ChatDocument, pattern: &Regex) -> Option<HistoryHit> {
    for message in doc.messages.iter().rev() {
        let Some(id) = message_id(message) else { continue };
        let role = message["role"].as_str();
        if !matches!(role, Some("user" | "assistant")) { continue; }
        let items = message["items"].as_array().into_iter().flatten().rev()
            .filter(|item| role == Some("assistant") && item["type"] == "text")
            .filter_map(|item| item["text"].as_str());
        for text in message["text"].as_str().into_iter().chain(items) {
            let Some(found) = pattern.find(text) else { continue };
            let start = text[..found.start()].char_indices().rev().nth(31).map_or(0, |(idx, _)| idx);
            let mut excerpt: String = text[start..].chars().take(EXCERPT_CHARS).collect();
            if start + excerpt.len() < text.len() { excerpt.push('…'); }
            if start > 0 { excerpt.insert(0, '…'); }
            return Some(HistoryHit { message_id: id.to_owned(), excerpt });
        }
    }
    None
}

pub(super) struct Search<'a> {
    filter: &'a HistoryFilter,
    title: String,
    body: Option<Regex>,
}

impl<'a> Search<'a> {
    pub fn new(query: &str, filter: &'a HistoryFilter) -> AppResult<Self> {
        let query = query.trim();
        let body = if filter.body && !query.is_empty() {
            Some(RegexBuilder::new(&regex::escape(query)).case_insensitive(true).build()
                .map_err(|_| crate::error::AppError::c("agent.requestTooLarge"))?)
        } else { None };
        Ok(Self { filter, title: query.to_lowercase(), body })
    }

    // Keep the same task projection across legacy messages and streamed batches.
    fn scan(&self, path: &Path, root: &str, row: &mut AgentChatSummary) -> AppResult<bool> {
        let live = self.filter.live.get(&row.id).copied();
        if let Some(index) = Index::read(path)? {
            if index.header.get("root").and_then(Value::as_str) != Some(root) { return Ok(false); }
            let mut scan = TaskScan::default();
            index.visit(path, |messages| {
                let batch = ChatDocument { messages, ..ChatDocument::default() };
                if let Some(pattern) = &self.body {
                    if let Some(hit) = body_hit(&batch, pattern) { row.hit = Some(hit); }
                }
                if self.filter.task.is_some() && live.is_none() { scan.visit(&batch.messages); }
                Ok(())
            })?;
            if self.filter.task.is_some() {
                row.task = Some(scan.finish(index.header.get("status").and_then(Value::as_str), live));
            }
        } else {
            let Some(doc) = read_legacy(path)? else { return Ok(false); };
            if doc.header.get("root").and_then(Value::as_str) != Some(root) { return Ok(false); }
            if self.filter.task.is_some() { row.task = Some(task_info(&doc, live)); }
            if let Some(pattern) = &self.body { row.hit = body_hit(&doc, pattern); }
        }
        if let (Some(stage), Some(task)) = (self.filter.task.as_deref(), &row.task) {
            if stage != "all" && stage != task.stage { return Ok(false); }
        }
        Ok(self.body.is_none() || row.hit.is_some())
    }

    /// Returns the matching summary, plus whether the chat belongs to this project’s pending history.
    /// The latter is counted before query/task filters so bulk deletion never depends on the
    /// drawer's current search result.
    pub fn read(&self, path: &Path, root: &str) -> AppResult<(Option<AgentChatSummary>, bool)> {
        let lock = document_lock(path);
        let _guard = lock.lock();
        let Some(mut row) = read_summary_unlocked(path)? else { return Ok((None, false)) };
        if row.root != root || row.is_blank() { return Ok((None, false)) }
        let project_pending = !row.archived;
        if self.body.is_none() && !self.title.is_empty()
            && !row.title.to_lowercase().contains(&self.title) {
            return Ok((None, project_pending));
        }
        if self.body.is_none() && self.filter.task.is_none() { return Ok((Some(row), project_pending)); }
        if !self.scan(path, root, &mut row).unwrap_or(false) { return Ok((None, project_pending)); }
        Ok((Some(row), project_pending))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_visible_text_is_searchable_and_the_latest_literal_hit_wins() {
        let doc = ChatDocument {
            messages: vec![
                json!({ "role": "user", "id": "u", "text": "earlier [X].*",
                    "attachments": [{"text": "hidden attachment"}] }),
                json!({ "role": "assistant", "id": "a", "items": [
                    {"type": "reasoning", "text": "hidden thoughts"},
                    {"type": "tool", "text": "hidden output"},
                    {"type": "text", "text": format!("{}[x].*结论{}", "前".repeat(90), "后".repeat(180))}
                ] }),
            ],
            ..ChatDocument::default()
        };
        let filter = HistoryFilter { body: true, ..Default::default() };
        let find = |term: &str| {
            let search = Search::new(term, &filter).unwrap();
            body_hit(&doc, search.body.as_ref().unwrap())
        };
        assert!(find("hidden").is_none());
        assert_eq!(find("earlier").unwrap().message_id, "u");
        let hit = find("[X].*").unwrap();
        assert_eq!(hit.message_id, "a");
        assert!(hit.excerpt.contains("[x].*结论"));
        assert!(hit.excerpt.starts_with('…') && hit.excerpt.ends_with('…'));
        assert!(hit.excerpt.chars().count() <= EXCERPT_CHARS + 2);
    }

    #[test]
    fn only_live_runs_can_be_running_and_pending_actions_take_precedence() {
        let mut doc = ChatDocument::default();
        assert_eq!(task_info(&doc, None).stage, "idle");
        doc.header.insert("status".into(), json!("running"));
        assert_eq!(task_info(&doc, None).stage, "stopped");
        assert_eq!(task_info(&doc, Some(false)).stage, "running");
        assert_eq!(task_info(&doc, Some(true)).stage, "waiting");
        doc.messages.push(json!({"id":"q","role":"assistant","items":[{"type":"question","complete":true}]}));
        let task = task_info(&doc, None);
        assert_eq!(task.stage, "waiting");
        assert_eq!(task.message_id.as_deref(), Some("q"));
        doc.messages[0]["items"][0]["answer"] = json!("ok");
        doc.messages.push(json!({"role":"assistant","items":[{"type":"plan","resolved":false}]}));
        assert_eq!(task_info(&doc, None).stage, "waiting");
        doc.messages[1]["items"][0]["resolved"] = json!(true);
        doc.header.insert("status".into(), json!("error"));
        assert_eq!(task_info(&doc, None).stage, "failed");
    }

    #[test]
    fn ordinary_followups_leave_outstanding_changes_visible() {
        let mut doc = ChatDocument::default();
        doc.messages.push(json!({"id":"source","role":"assistant","completion":"completed","changes":{
            "files":[{"path":"a"},{"path":"b"}], "revertedPaths":["a"]
        }}));
        doc.messages.push(json!({"role":"assistant","items":[{"type":"notice","text":"changed CLI"}]}));
        let task = task_info(&doc, None);
        assert_eq!((task.stage, task.files), ("review", 1));
        doc.messages[0]["changes"]["revertedAt"] = json!(55);
        let task = task_info(&doc, None);
        assert_eq!((task.stage, task.files), ("completed", 0));
        doc.messages[0]["changes"]["revertedAt"] = Value::Null;
        doc.messages.push(json!({"id":"later","role":"assistant","completion":"completed","durationMs":500}));
        let task = task_info(&doc, None);
        assert_eq!((task.stage, task.files, task.duration_ms), ("review", 1, Some(500)));
        assert_eq!(task.message_id.as_deref(), Some("source"));
    }

    #[test]
    fn review_is_per_reply_and_independent_of_undo_and_automated_review() {
        let mut doc = ChatDocument::default();
        doc.messages = vec![
            json!({"id":"source","role":"assistant","changes":{
                "files":[{"path":"a"},{"path":"b"},{"path":"c"}],
                "revertedPaths":["a"], "reviewedPaths":["b","b",false]
            }}),
            json!({"id":"ask","role":"user","command":"review"}),
            json!({"id":"review","role":"assistant","readOnly":true,"completion":"completed","durationMs":4000}),
        ];
        let task = task_info(&doc, None);
        assert_eq!((task.stage, task.files), ("review", 1));
        assert_eq!(task.message_id.as_deref(), Some("source"));
        assert_eq!(task.duration_ms, Some(4000));
        assert_eq!(task.total_files, 3);
        let serialized = serde_json::to_value(task).unwrap();
        assert_eq!(serialized["messageId"], "source");
        assert_eq!(serialized["durationMs"], 4000);
        assert_eq!(serialized["totalFiles"], 3);
        let live = task_info(&doc, Some(false));
        assert_eq!((live.total_files, live.duration_ms, live.message_id), (0, None, None));
        doc.messages[0]["changes"]["reviewedPaths"] = json!(["b","c"]);
        assert_eq!(task_info(&doc, None).stage, "completed");
        doc.messages[0]["changes"]["truncated"] = json!(true);
        assert_eq!(task_info(&doc, None).stage, "review");
        doc.messages.push(json!({"id":"next","role":"assistant","changes":{"files":[{"path":"c"}]}}));
        assert_eq!(task_info(&doc, None).files, 1);
    }

    #[test]
    fn streamed_renames_swaps_and_reverts_follow_the_last_active_edit() {
        let doc = ChatDocument {
            messages: vec![
                json!({"id":"first","role":"assistant","changes":{"files":[{"path":"a"},{"path":"b"}]}}),
                json!({"id":"swap","role":"assistant","changes":{
                    "files":[{"oldPath":"a","path":"b"},{"oldPath":"b","path":"a"}],
                    "reviewedPaths":["a"]
                }}),
                json!({"id":"move","role":"assistant","changes":{"files":[{"oldPath":"b","path":"c"}]}}),
                json!({"id":"undo","role":"assistant","changes":{
                    "files":[{"oldPath":"c","path":"d"}],"revertedPaths":["d"]
                }}),
                json!({"id":"ask","role":"user","command":"review"}),
                json!({"id":"later","role":"assistant","readOnly":true,"durationMs":123}),
            ],
            ..ChatDocument::default()
        };
        let task = task_info(&doc, None);
        assert_eq!((task.stage, task.files, task.total_files), ("review", 1, 2));
        assert_eq!(task.message_id.as_deref(), Some("move"));
        for cut in 1..doc.messages.len() {
            let mut scan = TaskScan::default();
            scan.visit(&doc.messages[..cut]);
            scan.visit(&doc.messages[cut..]);
            let streamed = scan.finish(None, None);
            assert_eq!(serde_json::to_value(streamed).unwrap(), serde_json::to_value(&task).unwrap());
        }
    }

    #[test]
    fn acknowledgement_clears_only_warning_and_truncation_not_notes_or_pending_files() {
        let mut doc = ChatDocument {
            messages: vec![
                json!({"id":"edit","role":"assistant","changes":{
                    "files":[{"path":"a"}],"reviewedPaths":["a"],"notes":[{"path":"a","resolved":false}]
                }}),
                json!({"id":"partial","role":"assistant","changeWarning":"overlap",
                    "changes":{"files":[],"truncated":true}}),
                json!({"id":"last","role":"assistant","text":"done"}),
            ],
            ..ChatDocument::default()
        };
        let task = task_info(&doc, None);
        assert_eq!((task.stage, task.truncated, task.files), ("review", true, 0));
        assert_eq!(task.message_id.as_deref(), Some("partial"));
        doc.messages[1]["changeAcknowledged"] = json!(true);
        let task = task_info(&doc, None);
        assert_eq!((task.stage, task.truncated), ("review", true));
        assert_eq!(task.message_id.as_deref(), Some("edit"));
        doc.messages[0]["changes"]["notes"][0]["resolved"] = json!(true);
        let checked = task_info(&doc, None);
        assert_eq!((checked.stage, checked.truncated), ("completed", true));
        doc.messages[2]["changeWarning"] = json!("unavailable");
        let warning = task_info(&doc, None);
        assert_eq!((warning.stage, warning.message_id.as_deref()), ("review", Some("last")));
        doc.messages[2]["changeAcknowledged"] = json!(true);
        doc.messages[0]["changes"]["reviewedPaths"] = json!([]);
        assert_eq!(task_info(&doc, None).files, 1);
    }

    #[test]
    fn overflow_is_visible_and_never_hides_pending_decisions_or_failures() {
        let mut scan = TaskScan::default();
        scan.visit(&[json!({"id":"large","role":"assistant","changes":{
            "files":[{"path":"x".repeat(super::super::RECENT_TEXT_BUDGET + 1)}]
        }})]);
        assert!(scan.limited && scan.truncated && scan.by_path.is_empty() && scan.pending.is_empty());
        scan.visit(&[json!({"id":"failed","role":"assistant","completion":"failed"})]);
        assert!(scan.last.as_ref().unwrap().failed);
        scan.visit(&[
            json!({"id":"question","role":"assistant","items":[{"type":"question"}]}),
            json!({"id":"plan","role":"assistant","items":[{"type":"plan"}]}),
        ]);
        let task = scan.finish(Some("error"), None);
        assert_eq!((task.stage, task.message_id.as_deref()), ("waiting", Some("question")));
    }
}
