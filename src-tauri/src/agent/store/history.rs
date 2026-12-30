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

// Local notices do not start a new turn. Keep this in sync with agentTurnChanges.ts.
fn last_turn(messages: &[Value]) -> Option<usize> {
    messages.iter().rposition(|message| {
        message["role"] != "assistant"
            || !message["completion"].is_null()
            || !message["changes"].is_null()
            || !message["text"].is_null()
            || message["items"].as_array().is_none_or(|items| {
                items.is_empty() || items.iter().any(|item| item["type"] != "notice")
            })
    })
}

pub(super) fn task_info(doc: &ChatDocument, live: Option<bool>) -> TaskInfo {
    // The saved transcript can still show the previous reply during a live run.
    if let Some(approval) = live {
        return TaskInfo {
            stage: if approval { "waiting" } else { "running" },
            files: 0,
            total_files: 0,
            truncated: false,
            duration_ms: None,
            message_id: None,
        };
    }
    let last_index = last_turn(&doc.messages);
    let last = last_index.map(|i| &doc.messages[i]).filter(|reply| reply["role"] == "assistant");
    // Read-only /review replies do not acknowledge their source files.
    let mut owner = last_index;
    while let Some(index) = owner {
        let reply = &doc.messages[index];
        if index < 2 || reply["role"] != "assistant" || reply["readOnly"] != true
            || reply["changes"]["files"].as_array().is_some_and(|files| !files.is_empty())
            || doc.messages[index - 1]["role"] != "user" || doc.messages[index - 1]["command"] != "review"
        {
            break;
        }
        owner = last_turn(&doc.messages[..index - 1]);
    }
    let source = owner.map(|i| &doc.messages[i]).filter(|reply| reply["role"] == "assistant");
    let pending = doc.messages.iter().rev()
        .find(|message| find_pending_question(std::slice::from_ref(*message)))
        .or_else(|| doc.messages.iter().rev()
            .find(|message| find_unhandled_plan_action(std::slice::from_ref(*message))));
    describe_task(doc, last, source, pending)
}

fn describe_task(doc: &ChatDocument, last: Option<&Value>, source: Option<&Value>, pending: Option<&Value>) -> TaskInfo {
    let changes = source.and_then(|message| message.get("changes"));
    let total_files = changes.and_then(|value| value["files"].as_array()).map_or(0, Vec::len);
    let outstanding = changes.filter(|value| value["revertedAt"].is_null());
    let truncated = outstanding.is_some_and(|value| value["truncated"] == true);
    let files = outstanding.map_or(0, |changes| {
        let handled: HashSet<_> = ["revertedPaths", "reviewedPaths"].into_iter()
            .flat_map(|key| changes[key].as_array().into_iter().flatten())
            .filter_map(Value::as_str).collect();
        changes["files"].as_array().into_iter().flatten()
            .filter_map(|file| file["path"].as_str()).filter(|path| !handled.contains(*path)).count()
    });
    let status = doc.header.get("status").and_then(Value::as_str);
    let completion = last.and_then(|message| message["completion"].as_str());
    let stage = if pending.is_some() {
        "waiting"
    } else if status == Some("error") || completion == Some("failed") {
        "failed"
    } else if matches!(status, Some("running" | "cancelled")) || completion == Some("stopped") {
        "stopped"
    } else if files > 0 || truncated {
        "review"
    } else if last.is_some() {
        "completed"
    } else {
        "idle"
    };
    let target = if stage == "review" { source } else { pending };
    TaskInfo {
        stage,
        files,
        total_files,
        truncated,
        duration_ms: pending.or(last).and_then(|message| message["durationMs"].as_u64()),
        message_id: target.and_then(message_id).map(str::to_owned),
    }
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

    // Scan one batch at a time. Keep only the current turn, its change owner and unresolved
    // cards, even when the /review prompt and reply straddle a batch boundary.
    fn scan(&self, path: &Path, root: &str, row: &mut AgentChatSummary) -> AppResult<bool> {
        let live = self.filter.live.get(&row.id).copied();
        if let Some(index) = Index::read(path)? {
            if index.header.get("root").and_then(Value::as_str) != Some(root) { return Ok(false); }
            let mut last: Option<Value> = None;
            let mut source = None;
            let mut question = None;
            let mut plan = None;
            let mut review = false;
            let mut seen = 0;
            index.visit(path, |messages| {
                let batch = ChatDocument { messages, ..ChatDocument::default() };
                if let Some(pattern) = &self.body {
                    if let Some(hit) = body_hit(&batch, pattern) { row.hit = Some(hit); }
                }
                if self.filter.task.is_none() || live.is_some() { return Ok(()); }
                for message in batch.messages {
                    let one = std::slice::from_ref(&message);
                    if find_pending_question(one) { question = Some(message.clone()); }
                    if find_unhandled_plan_action(one) { plan = Some(message.clone()); }
                    let follows_review = review && seen >= 2 && message["role"] == "assistant"
                        && message["readOnly"] == true
                        && !message["changes"]["files"].as_array().is_some_and(|files| !files.is_empty());
                    review = message["role"] == "user" && message["command"] == "review";
                    seen += 1;
                    if last_turn(one).is_none() { continue; }
                    if !review && !follows_review {
                        source = (message["role"] == "assistant").then(|| message.clone());
                    }
                    last = Some(message);
                }
                Ok(())
            })?;
            if self.filter.task.is_some() {
                let doc = ChatDocument { header: index.header, messages: Vec::new() };
                let reply = last.as_ref().filter(|m| m["role"] == "assistant");
                let owner = if review { None } else { source.as_ref() };
                row.task = Some(if live.is_some() { task_info(&doc, live) } else {
                    describe_task(&doc, reply, owner, question.as_ref().or(plan.as_ref()))
                });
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
}
