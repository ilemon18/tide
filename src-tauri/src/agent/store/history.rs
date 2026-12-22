//! Explicit task or message searches. Ordinary title searches only stream headers.
use super::{
    document_lock, find_pending_question, find_unhandled_plan_action, message_id,
    read_document, read_summary_unlocked, AgentChatSummary, AppResult, ChatDocument,
};
use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::Path;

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
pub struct TaskInfo {
    pub stage: &'static str,
    pub files: usize,
}

pub(super) fn task_info(doc: &ChatDocument, live: Option<bool>) -> TaskInfo {
    let last = doc.messages.iter().rev().find(|message| {
        message["role"] == "assistant" && (message.get("completion").is_some()
            || message.get("changes").is_some() || message.get("text").is_some()
            || message["items"].as_array().is_some_and(|items| {
                items.iter().any(|item| item["type"] != "notice")
            }))
    });
    let mut files = 0;
    if let Some(changes) = last.and_then(|message| message.get("changes")) {
        let reverted: HashSet<_> = changes["revertedPaths"].as_array().into_iter().flatten()
            .filter_map(Value::as_str).collect();
        if changes["revertedAt"].as_u64().is_none() {
            files = changes["files"].as_array().into_iter().flatten()
                .filter_map(|file| file["path"].as_str()).filter(|path| !reverted.contains(*path)).count();
        }
    }
    let status = doc.header.get("status").and_then(Value::as_str);
    let completion = last.and_then(|message| message["completion"].as_str());
    let stage = if let Some(approval) = live {
        if approval { "waiting" } else { "running" }
    } else if find_pending_question(&doc.messages) || find_unhandled_plan_action(&doc.messages) {
        "waiting"
    } else if status == Some("error") || completion == Some("failed") {
        "failed"
    } else if matches!(status, Some("running" | "cancelled")) || completion == Some("stopped") {
        "stopped"
    } else if files > 0 || last.is_some_and(|message| message["changes"]["truncated"] == true
        && message["changes"]["revertedAt"].is_null()) {
        "review"
    } else if last.is_some() {
        "completed"
    } else {
        "idle"
    };
    TaskInfo { stage, files }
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

    /// Returns the matching summary, plus whether the file is an unarchived chat in this project.
    /// The latter is counted before query/task filters so bulk deletion never depends on the
    /// drawer's current search result.
    pub fn read(&self, path: &Path, root: &str) -> AppResult<(Option<AgentChatSummary>, bool)> {
        let lock = document_lock(path);
        let _guard = lock.lock();
        let Some(mut row) = read_summary_unlocked(path)? else { return Ok((None, false)) };
        if row.root != root { return Ok((None, false)) }
        let project_pending = !row.archived;
        if self.body.is_none() && !self.title.is_empty()
            && !row.title.to_lowercase().contains(&self.title) {
            return Ok((None, project_pending));
        }
        if self.body.is_none() && self.filter.task.is_none() { return Ok((Some(row), project_pending)); }
        // Only materialize one bounded, matching-project document, under the same lock as its header.
        let Ok(Some(doc)) = read_document(path) else { return Ok((None, project_pending)) };
        if doc.header.get("root").and_then(Value::as_str) != Some(root) {
            return Ok((None, project_pending));
        }
        if let Some(stage) = self.filter.task.as_deref() {
            let task = task_info(&doc, self.filter.live.get(&row.id).copied());
            if stage != "all" && stage != task.stage { return Ok((None, project_pending)); }
            row.task = Some(task);
        }
        if let Some(pattern) = &self.body {
            let Some(hit) = body_hit(&doc, pattern) else { return Ok((None, project_pending)) };
            row.hit = Some(hit);
        }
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
        doc.messages.push(json!({"role":"assistant","items":[{"type":"question","complete":true}]}));
        assert_eq!(task_info(&doc, None).stage, "waiting");
        doc.messages[0]["items"][0]["answer"] = json!("ok");
        doc.messages.push(json!({"role":"assistant","items":[{"type":"plan","resolved":false}]}));
        assert_eq!(task_info(&doc, None).stage, "waiting");
        doc.messages[1]["items"][0]["resolved"] = json!(true);
        doc.header.insert("status".into(), json!("error"));
        assert_eq!(task_info(&doc, None).stage, "failed");
    }

    #[test]
    fn review_counts_remaining_files_from_the_latest_reply_only() {
        let mut doc = ChatDocument::default();
        doc.messages.push(json!({"role":"assistant","completion":"completed","changes":{
            "files":[{"path":"a"},{"path":"b"}], "revertedPaths":["a"]
        }}));
        doc.messages.push(json!({"role":"assistant","items":[{"type":"notice","text":"changed CLI"}]}));
        let task = task_info(&doc, None);
        assert_eq!((task.stage, task.files), ("review", 1));
        doc.messages[0]["changes"]["revertedAt"] = json!(55);
        let task = task_info(&doc, None);
        assert_eq!((task.stage, task.files), ("completed", 0));
        doc.messages[0]["changes"]["revertedAt"] = Value::Null;
        doc.messages.push(json!({"role":"assistant","completion":"completed"}));
        let task = task_info(&doc, None);
        assert_eq!((task.stage, task.files), ("completed", 0));
    }
}
