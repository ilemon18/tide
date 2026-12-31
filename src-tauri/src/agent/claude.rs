//! Claude Code in `-p --output-format stream-json` mode.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use serde_json::Value;

use super::question::{self, Piece};
use super::{
    system_instructions, uuid_v4, AgentEvent, AgentSessionAction, AgentTurnRequest, AgentUsage,
    Launch,
};

/// One process per user turn. The first turn names its own session so a follow-up can resume
/// it; a restore keeps the id in the transcript.
pub fn launch(
    program: &Path,
    request: &AgentTurnRequest,
    root: &Path,
    custom_prompt: &str,
) -> Launch {
    let mut args: Vec<String> = vec![
        "-p".into(),
        "--verbose".into(),
        "--output-format".into(),
        "stream-json".into(),
        "--include-partial-messages".into(),
        "--input-format".into(), "stream-json".into(),
        "--permission-prompt-tool".into(), "stdio".into(),
        "--permission-mode".into(),
        match request.permission() {
            super::AgentPermissionMode::ReadOnly => "plan".into(),
            super::AgentPermissionMode::WorkspaceWrite => "acceptEdits".into(),
            super::AgentPermissionMode::FullAccess => "bypassPermissions".into(),
        },
    ];
    if request.permission() == super::AgentPermissionMode::FullAccess {
        args.push("--allow-dangerously-skip-permissions".into());
    }
    args.push("--append-system-prompt".into());
    args.push(system_instructions(root, custom_prompt));
    if let Some(model) = request.model.as_deref().filter(|m| !m.is_empty()) {
        args.push("--model".into());
        // Claude Code derives its context budget from the model name and clamps anything it does
        // not recognise to 200k. Its own `[1m]` tag is the one way past that, and the CLI strips the
        // suffix before calling the API, so the relay still sees the real id. A configured window of
        // a million or more asks for that tag; smaller windows cannot be expressed at all.
        args.push(if request.context_window.is_some_and(|window| window >= crate::agent_providers::CLAUDE_ONE_MILLION) {
            format!("{model}[1m]")
        } else {
            model.to_string()
        });
    }
    if let Some(effort) = request.effort.as_deref().filter(|e| !e.is_empty()) {
        args.push("--effort".into());
        args.push(effort.to_string());
    }
    let session = request.session_id.as_deref().filter(|id| !id.is_empty());
    match request.session_action {
        AgentSessionAction::Resume if session.is_some() => {
            args.push("--resume".into());
            args.push(session.unwrap_or_default().to_string());
        }
        AgentSessionAction::Fork if session.is_some() => {
            args.push("--resume".into());
            args.push(session.unwrap_or_default().to_string());
            args.push("--fork-session".into());
        }
        _ => {
            args.push("--session-id".into());
            args.push(uuid_v4());
        }
    }
    Launch {
        program: program.to_path_buf(),
        args,
    }
}

#[derive(Default)]
pub struct State {
    text_id: Option<String>,
    seq: u64,
    questions: question::Parser,
    /// Tool ids already announced, so the final `assistant` event does not duplicate them
    tools: HashSet<String>,
    /// Any text delta seen: the assistant event then carries the same text again
    streamed: bool,
    // Index -> (UI item id, block kind, complete raw bytes received).
    blocks: HashMap<u64, (String, String, String)>,
    final_messages: HashSet<String>,
    /// Current session model, initially from the request and refreshed by Claude's init event.
    model: Option<String>,
    /// Input-side usage of the latest individual model message, never result-level accumulated usage.
    context_tokens: Option<u64>,
}

impl State {
    pub fn with_model(model: Option<String>) -> Self {
        Self {
            model: model.filter(|model| !model.is_empty()),
            ..Self::default()
        }
    }
}

fn next_text_id(seq: &mut u64) -> String {
    *seq += 1;
    format!("text-{seq}")
}

fn next_question_id(seq: &mut u64) -> String {
    *seq += 1;
    format!("question-{seq}")
}

fn piece_events(
    pieces: Vec<Piece>,
    text_id: &mut Option<String>,
    seq: &mut u64,
) -> Vec<AgentEvent> {
    let mut out = Vec::new();
    for piece in pieces {
        match piece {
            Piece::Text(text) if !text.is_empty() => {
                let id = text_id.get_or_insert_with(|| next_text_id(seq)).clone();
                out.push(AgentEvent::TextDelta { item_id: id, text });
            }
            Piece::Question(question) => {
                out.push(AgentEvent::Question {
                    item_id: next_question_id(seq),
                    header: question.header,
                    question: question.question,
                    multi_select: question.multi_select,
                    options: question.options,
                });
                // Text after a question is a separate item; otherwise the reducer would append it
                // to the text item before the question and lose the original source order.
                *text_id = None;
            }
            Piece::Invalid(text) => {
                if !text.is_empty() {
                    let id = text_id.get_or_insert_with(|| next_text_id(seq)).clone();
                    out.push(AgentEvent::TextDelta {
                        item_id: id,
                        text: text.clone(),
                    });
                    out.push(AgentEvent::QuestionInvalid { text });
                }
            }
            Piece::Text(_) => {}
        }
    }
    out
}

fn push_text(state: &mut State, text: &str) -> Vec<AgentEvent> {
    let pieces = state.questions.push(text);
    piece_events(pieces, &mut state.text_id, &mut state.seq)
}

/// Flush a partial marker or an unclosed text block before the process reports `Done`.
pub fn flush(state: &mut State) -> Vec<AgentEvent> {
    let pieces = state.questions.flush();
    piece_events(pieces, &mut state.text_id, &mut state.seq)
}

fn clip(value: &str) -> String {
    const MAX: usize = 64 * 1024;
    if value.len() <= MAX {
        return value.to_string();
    }
    let mut end = MAX;
    while end > 0 && !value.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}\n… [output truncated at 64 KiB]", &value[..end])
}

fn content_text(content: Option<&Value>) -> String {
    match content {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(|item| item.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join("\n"),
        Some(other) => other.to_string(),
        None => String::new(),
    }
}

fn token_count(usage: &Value, key: &str) -> u64 {
    usage.get(key).and_then(Value::as_u64).unwrap_or(0)
}

fn has_token_count(usage: &Value) -> bool {
    [
        "input_tokens",
        "cache_read_input_tokens",
        "cache_creation_input_tokens",
        "output_tokens",
    ]
    .iter()
    .any(|key| usage.get(*key).and_then(Value::as_u64).is_some())
}

fn has_input_usage(usage: &Value) -> bool {
    ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"].iter()
        .any(|key| usage.get(*key).and_then(Value::as_u64).is_some())
}

fn result_context_window(value: &Value, model: Option<&str>) -> Option<u64> {
    let model = model?;
    value
        .get("modelUsage")
        .and_then(|usage| usage.get(model))
        .and_then(|usage| usage.get("contextWindow"))
        .and_then(Value::as_u64)
        .filter(|window| *window > 0)
}

fn result_usage(value: &Value, model: Option<&str>) -> Option<AgentUsage> {
    let usage = value.get("usage").filter(|usage| usage.is_object());
    let cost_usd = value
        .get("total_cost_usd")
        .and_then(Value::as_f64)
        .filter(|cost| cost.is_finite() && *cost >= 0.0);
    if !usage.is_some_and(has_token_count) && cost_usd.is_none() {
        return None;
    }
    let usage = usage.unwrap_or(&Value::Null);
    let input_tokens = token_count(usage, "input_tokens");
    let cached_input_tokens = token_count(usage, "cache_read_input_tokens");
    let cache_write_input_tokens = token_count(usage, "cache_creation_input_tokens");
    let output_tokens = token_count(usage, "output_tokens");
    // Claude reports reasoning as part of the output token stream, not as a separate field.
    let reasoning_output_tokens = 0;
    let total_tokens = input_tokens
        .saturating_add(cached_input_tokens)
        .saturating_add(cache_write_input_tokens)
        .saturating_add(output_tokens);
    Some(AgentUsage {
        input_tokens,
        cached_input_tokens,
        cache_write_input_tokens,
        output_tokens,
        reasoning_output_tokens,
        total_tokens,
        cost_usd,
        context_tokens: None,
        context_window: result_context_window(value, model),
    })
}

/// Parse streaming usage from message_delta events during response generation.
/// This provides incremental token counts as the response streams, before the final result.
fn parse_streaming_usage(usage: &Value) -> Option<AgentUsage> {
    if !usage.is_object() || !has_token_count(usage) {
        return None;
    }
    let input_tokens = token_count(usage, "input_tokens");
    let cached_input_tokens = token_count(usage, "cache_read_input_tokens");
    let cache_write_input_tokens = token_count(usage, "cache_creation_input_tokens");
    let output_tokens = token_count(usage, "output_tokens");
    let reasoning_output_tokens = 0;
    let context_tokens = input_tokens
        .saturating_add(cached_input_tokens)
        .saturating_add(cache_write_input_tokens);
    let total_tokens = input_tokens
        .saturating_add(cached_input_tokens)
        .saturating_add(cache_write_input_tokens)
        .saturating_add(output_tokens);

    // Streaming events don't include cost or context window info yet
    Some(AgentUsage {
        input_tokens,
        cached_input_tokens,
        cache_write_input_tokens,
        output_tokens,
        reasoning_output_tokens,
        total_tokens,
        cost_usd: None,
        context_tokens: has_input_usage(usage).then_some(context_tokens),
        context_window: None,
    })
}

pub fn translate(line: &str, state: &mut State) -> Vec<AgentEvent> {
    let value: Value = match serde_json::from_str(line) {
        Ok(value) => value,
        // Not every stdout line is JSON (warnings from wrappers): keep it visible in the log
        Err(_) => return vec![AgentEvent::Stderr { text: line.to_string() }],
    };
    let kind = value.get("type").and_then(Value::as_str).unwrap_or_default();
    let session = value.get("session_id").and_then(Value::as_str);
    let mut out = Vec::new();

    match kind {
        "system" => {
            if value.get("subtype").and_then(Value::as_str) == Some("init") {
                if let Some(model) = value
                    .get("model")
                    .and_then(Value::as_str)
                    .filter(|model| !model.is_empty())
                {
                    state.model = Some(model.to_string());
                }
                if let Some(id) = session {
                    out.push(AgentEvent::Session {
                        session_id: id.to_string(),
                    });
                }
            }
        }
        "stream_event" => {
            let Some(event) = value.get("event") else {
                return out;
            };
            match event.get("type").and_then(Value::as_str).unwrap_or_default() {
                "content_block_start" => {
                    let block = event.get("content_block");
                    let index = event["index"].as_u64().unwrap_or(0);
                    match block.and_then(|b| b.get("type")).and_then(Value::as_str) {
                        Some("text") => {
                            state.text_id = Some(next_text_id(&mut state.seq));
                            state.blocks.insert(index, (state.text_id.clone().unwrap_or_default(), "text".into(), String::new()));
                            if let Some(text) = event["content_block"]["text"].as_str().filter(|s| !s.is_empty()) {
                                if let Some(block) = state.blocks.get_mut(&index) { block.2.push_str(text); }
                                out.extend(push_text(state, text));
                            }
                        }
                        Some("thinking") => {
                            state.seq += 1;
                            let id = format!("think-{}", state.seq);
                            let text = event["content_block"]["thinking"].as_str().unwrap_or_default();
                            state.blocks.insert(index, (id.clone(), "thinking".into(), text.into()));
                            out.push(AgentEvent::Thinking { item_id: id, text: text.into() });
                        }
                        Some("tool_use") => {
                            let id = block
                                .and_then(|b| b.get("id"))
                                .and_then(Value::as_str)
                                .unwrap_or_default();
                            let name = block
                                .and_then(|b| b.get("name"))
                                .and_then(Value::as_str)
                                .unwrap_or("tool");
                            if !id.is_empty() {
                                state.blocks.insert(index, (id.into(), "tool_use".into(), String::new()));
                                state.tools.insert(id.to_string());
                                out.push(AgentEvent::ToolStart {
                                    item_id: id.to_string(),
                                    title: name.to_string(),
                                });
                            }
                        }
                        _ => {}
                    }
                }
                "content_block_delta" => {
                    let index = event["index"].as_u64().unwrap_or(0);
                    let delta = &event["delta"];
                    let kind = delta["type"].as_str().unwrap_or_default();
                    let text = delta[if kind == "thinking_delta" { "thinking" } else if kind == "input_json_delta" { "partial_json" } else { "text" }].as_str().unwrap_or_default();
                    if let Some(block) = state.blocks.get_mut(&index) {
                        block.2.push_str(text);
                        let id = block.0.clone();
                        if kind == "thinking_delta" {
                            out.push(AgentEvent::Thinking { item_id: id, text: text.into() });
                        } else if kind == "input_json_delta" {
                            out.push(AgentEvent::ToolDetail { item_id: id, detail: clip(&block.2) });
                        } else if kind == "text_delta" {
                            state.streamed = true;
                            out.extend(push_text(state, text));
                        }
                    }
                }
                "content_block_stop" => {
                    out.extend(flush(state));
                    if let Some(block) = state.blocks.get(&event["index"].as_u64().unwrap_or(0)) {
                        if block.1 != "tool_use" { out.push(AgentEvent::ItemComplete { item_id: block.0.clone(), text: None }); }
                    }
                    state.text_id = None;
                }
                "message_start" => {
                    out.extend(flush(state));
                    state.blocks.clear();
                    state.streamed = false;
                    if let Some(usage) = event.get("message").and_then(|message| message.get("usage")).and_then(parse_streaming_usage) {
                        state.context_tokens = usage.context_tokens;
                        out.push(AgentEvent::Usage { usage, session_usage: None });
                    }
                }
                "message_delta" => {
                    // Stream incremental usage updates during response generation
                    if let Some(usage) = event.get("usage") {
                        if let Some(mut agent_usage) = parse_streaming_usage(usage) {
                            if agent_usage.context_tokens.is_some() { state.context_tokens = agent_usage.context_tokens; }
                            agent_usage.context_tokens = state.context_tokens;
                            out.push(AgentEvent::Usage {
                                usage: agent_usage,
                                session_usage: None,
                            });
                        }
                    }
                }
                _ => {}
            }
        }
        "assistant" => {
            if let Some(id) = value["message"]["id"].as_str() {
                if !state.final_messages.insert(id.into()) { return out; }
            }
            if let Some(usage) = value.get("message").and_then(|message| message.get("usage")).and_then(parse_streaming_usage) {
                if usage.context_tokens.is_some() { state.context_tokens = usage.context_tokens; }
            }
            let blocks = value
                .get("message")
                .and_then(|m| m.get("content"))
                .and_then(Value::as_array);
            let Some(blocks) = blocks else {
                return out;
            };
            for (index, block) in blocks.iter().enumerate() {
                match block.get("type").and_then(Value::as_str).unwrap_or_default() {
                    "text" => {
                        if let Some(text) = block.get("text").and_then(Value::as_str) {
                            if let Some((id, _, previous)) = state.blocks.get(&(index as u64)).cloned() {
                                if let Some(suffix) = text.strip_prefix(&previous).filter(|s| !s.is_empty()) {
                                    state.text_id = Some(id.clone());
                                    out.extend(push_text(state, suffix));
                                    out.extend(flush(state));
                                }
                                if text != previous && !text.contains(question::QUESTION_START) && !previous.contains(question::QUESTION_START) {
                                    out.push(AgentEvent::ItemComplete { item_id: id, text: Some(text.into()) });
                                }
                            } else {
                                state.text_id = Some(next_text_id(&mut state.seq));
                                out.extend(push_text(state, text));
                                out.extend(flush(state));
                            }
                            state.text_id = None;
                        }
                    }
                    "tool_use" => {
                        let id = block.get("id").and_then(Value::as_str).unwrap_or_default();
                        if id.is_empty() {
                            continue;
                        }
                        if state.tools.insert(id.to_string()) {
                            out.push(AgentEvent::ToolStart {
                                item_id: id.to_string(),
                                title: block
                                    .get("name")
                                    .and_then(Value::as_str)
                                    .unwrap_or("tool")
                                    .to_string(),
                            });
                        }
                        if let Some(input) = block.get("input") {
                            out.push(AgentEvent::ToolDetail {
                                item_id: id.to_string(),
                                detail: clip(&input.to_string()),
                            });
                        }
                    }
                    "thinking" => {
                        if let Some(text) = block.get("thinking").or_else(|| block.get("text")).and_then(Value::as_str) {
                            if let Some((id, _, _)) = state.blocks.get(&(index as u64)) {
                                out.push(AgentEvent::ItemComplete { item_id: id.clone(), text: Some(text.into()) });
                            } else {
                                state.seq += 1;
                                out.push(AgentEvent::Thinking { item_id: format!("think-{}-{index}", state.seq), text: text.into() });
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
        "user" => {
            let Some(blocks) = value
                .get("message")
                .and_then(|m| m.get("content"))
                .and_then(Value::as_array)
            else {
                return out;
            };
            for block in blocks {
                if block.get("type").and_then(Value::as_str) != Some("tool_result") {
                    continue;
                }
                let Some(id) = block.get("tool_use_id").and_then(Value::as_str) else {
                    continue;
                };
                let ok = !block.get("is_error").and_then(Value::as_bool).unwrap_or(false);
                let output = content_text(block.get("content"));
                out.push(AgentEvent::ToolEnd {
                    item_id: id.to_string(),
                    ok,
                    output: (!output.is_empty()).then(|| clip(&output)),
                });
            }
        }
        "result" => {
            if let Some(mut usage) = result_usage(&value, state.model.as_deref()) {
                usage.context_tokens = state.context_tokens;
                out.push(AgentEvent::Usage {
                    usage,
                    session_usage: None,
                });
            }
            let failed = value.get("is_error").and_then(Value::as_bool).unwrap_or(false)
                || value
                    .get("subtype")
                    .and_then(Value::as_str)
                    .is_some_and(|subtype| subtype != "success");
            if failed {
                let message = value
                    .get("result")
                    .and_then(Value::as_str)
                    .filter(|text| !text.is_empty())
                    .or_else(|| value.get("subtype").and_then(Value::as_str))
                    .unwrap_or("Claude Code reported an error.");
                out.push(AgentEvent::Notice {
                    text: clip(message),
                });
            }
        }
        "error" => {
            let message = value
                .get("error")
                .and_then(Value::as_str)
                .or_else(|| value.get("message").and_then(Value::as_str))
                .unwrap_or("Claude Code reported an error.");
            out.push(AgentEvent::Notice {
                text: clip(message),
            });
        }
        _ => {}
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn request(read_only: bool) -> AgentTurnRequest {
        AgentTurnRequest {
            run_id: "run-test".into(),
            chat_id: "chat-1".into(),
            root: "/tmp".into(),
            provider: "claude".into(),
            custom_provider_id: None,
            session_action: AgentSessionAction::New,
            session_id: None,
            thread_name: None,
            model: None,
            context_window: None,
            effort: None,
            prompt: "hi".into(),
            context: None,
            quote: None,
            mentions: Vec::new(), attachments: Vec::new(),
            read_only,
            permission_mode: super::super::AgentPermissionMode::WorkspaceWrite,
            menu_bar_task: None,
        }
    }

    fn session_request(action: AgentSessionAction, session_id: Option<&str>) -> AgentTurnRequest {
        let mut request = request(false);
        request.session_action = action;
        request.session_id = session_id.map(str::to_string);
        request
    }

    fn question_marker() -> String {
        format!(
            "{}{}{}",
            question::QUESTION_START,
            r#"{"header":"Decision","question":"Which option?","multiSelect":false,"options":[{"label":"A","description":"First"},{"label":"B","description":"Second"}]}"#,
            question::QUESTION_END
        )
    }

    fn translate_usage(events: &[AgentEvent]) -> &AgentUsage {
        events
            .iter()
            .find_map(|event| match event {
                AgentEvent::Usage { usage, .. } => Some(usage),
                _ => None,
            })
            .expect("result should include usage")
    }

    fn stream_text(state: &mut State, text: &str) -> Vec<AgentEvent> {
        translate(
            r#"{"type":"stream_event","event":{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}}"#,
            state,
        );
        let delta = serde_json::to_string(&json!({
            "type": "stream_event",
            "event": {
                "type": "content_block_delta",
                "index": 0,
                "delta": { "type": "text_delta", "text": text }
            }
        }))
        .expect("stream event should serialize");
        let mut events = translate(&delta, state);
        events.extend(translate(
            r#"{"type":"stream_event","event":{"type":"content_block_stop","index":0}}"#,
            state,
        ));
        events
    }

    #[test]
    fn thinking_and_tool_input_stream_before_the_final_assistant_message() {
        let mut state = State::default();
        translate(r#"{"type":"stream_event","event":{"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}}"#, &mut state);
        let events = translate(r#"{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"分析🙂"}}}"#, &mut state);
        assert!(matches!(&events[0], AgentEvent::Thinking { text, .. } if text == "分析🙂"));
        translate(r#"{"type":"stream_event","event":{"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"t","name":"Bash"}}}"#, &mut state);
        let events = translate(r#"{"type":"stream_event","event":{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\"command\":\"pwd\"}"}}}"#, &mut state);
        assert!(matches!(&events[0], AgentEvent::ToolDetail { detail, .. } if detail.contains("pwd")));
        let final_message = r#"{"type":"assistant","message":{"id":"m","content":[{"type":"thinking","thinking":"分析🙂"},{"type":"tool_use","id":"t","name":"Bash","input":{"command":"pwd"}}]}}"#;
        let events = translate(final_message, &mut state);
        assert!(!events.iter().any(|e| matches!(e, AgentEvent::Thinking { .. } | AgentEvent::ToolStart { .. })));
        assert!(translate(final_message, &mut state).is_empty());
    }

    #[test]
    fn full_access_is_explicit_and_planning_overrides_it() {
        let mut r = request(false);
        r.permission_mode = super::super::AgentPermissionMode::FullAccess;
        assert!(launch(Path::new("claude"), &r, Path::new("/tmp"), "").args.contains(&"bypassPermissions".into()));
        r.read_only = true;
        assert!(!launch(Path::new("claude"), &r, Path::new("/tmp"), "").args.contains(&"bypassPermissions".into()));
    }

    #[test]
    fn custom_prompt_is_appended_to_claudes_system_prompt() {
        let launch = launch(Path::new("claude"), &request(false), Path::new("/tmp"), "Use tabs.");
        let system_prompt = launch
            .args
            .windows(2)
            .find(|args| args[0] == "--append-system-prompt")
            .map(|args| args[1].as_str())
            .expect("system prompt arg");
        assert!(system_prompt.contains("Tide workspace root"));
        assert!(system_prompt.contains("User-provided custom prompt:\nUse tabs."));
    }

    #[test]
    fn a_million_window_tags_the_model_so_the_cli_reaches_its_1m_budget() {
        // Claude Code clamps an unrecognised model to 200k; the `[1m]` tag is the only way past it,
        // and the CLI strips the suffix before calling the API.
        let mut r = request(false);
        r.model = Some("MiniMax-M3".into());
        r.context_window = Some(1_000_000);
        let tagged = launch(Path::new("claude"), &r, Path::new("/tmp"), "");
        assert!(tagged.args.windows(2).any(|args| args[0] == "--model" && args[1] == "MiniMax-M3[1m]"));

        // Below a million nothing can be expressed, so the id must stay verbatim.
        r.context_window = Some(500_000);
        let exact = launch(Path::new("claude"), &r, Path::new("/tmp"), "");
        assert!(exact.args.windows(2).any(|args| args[0] == "--model" && args[1] == "MiniMax-M3"));
        // Unset leaves the CLI's own value alone.
        r.context_window = None;
        let unset = launch(Path::new("claude"), &r, Path::new("/tmp"), "");
        assert!(unset.args.windows(2).any(|args| args[0] == "--model" && args[1] == "MiniMax-M3"));
    }

    #[test]
    fn read_only_uses_plan_mode_without_dangerous_permissions() {
        let launch = launch(Path::new("claude"), &request(true), Path::new("/tmp"), "");
        assert!(launch.args.windows(2).any(|args| {
            args[0] == "--permission-mode" && args[1] == "plan"
        }));
        assert!(!launch.args.iter().any(|arg| arg == "bypassPermissions"));
        assert!(!launch
            .args
            .iter()
            .any(|arg| arg == "--allow-dangerously-skip-permissions"));
    }

    #[test]
    fn writable_turns_use_controlled_edit_permissions() {
        let launch = launch(Path::new("claude"), &request(false), Path::new("/tmp"), "");
        assert!(launch.args.windows(2).any(|args| {
            args[0] == "--permission-mode" && args[1] == "acceptEdits"
        }));
        assert!(!launch
            .args
            .iter()
            .any(|arg| arg == "--allow-dangerously-skip-permissions"));
    }

    #[test]
    fn new_session_ignores_an_inherited_id() {
        let launch = launch(
            Path::new("claude"),
            &session_request(AgentSessionAction::New, Some("old-session")),
            Path::new("/tmp"),
            "",
        );
        assert!(launch.args.windows(2).any(|args| args[0] == "--session-id"));
        assert!(!launch.args.iter().any(|arg| arg == "--resume"));
    }

    #[test]
    fn resume_uses_claude_resume_without_forking() {
        let launch = launch(
            Path::new("claude"),
            &session_request(AgentSessionAction::Resume, Some("session-1")),
            Path::new("/tmp"),
            "",
        );
        assert!(launch
            .args
            .windows(2)
            .any(|args| args[0] == "--resume" && args[1] == "session-1"));
        assert!(!launch.args.iter().any(|arg| arg == "--fork-session"));
    }

    #[test]
    fn fork_resumes_then_forks_the_native_session() {
        let launch = launch(
            Path::new("claude"),
            &session_request(AgentSessionAction::Fork, Some("session-1")),
            Path::new("/tmp"),
            "",
        );
        assert!(launch
            .args
            .windows(2)
            .any(|args| args[0] == "--resume" && args[1] == "session-1"));
        assert!(launch.args.iter().any(|arg| arg == "--fork-session"));
    }

    #[test]
    fn streamed_question_preserves_text_order_and_hides_final_duplicate() {
        let mut state = State::default();
        let text = format!("before\n{}\nafter", question_marker());
        let events = stream_text(&mut state, &text);
        assert!(matches!(&events[0], AgentEvent::TextDelta { text, .. } if text == "before\n"));
        let question_index = events
            .iter()
            .position(|event| matches!(event, AgentEvent::Question { header, .. } if header == "Decision"))
            .expect("question event");
        assert!(events[question_index + 1..]
            .iter()
            .any(|event| matches!(event, AgentEvent::TextDelta { text, .. } if text == "\nafter")));

        let final_event = serde_json::to_string(&json!({
            "type": "assistant",
            "message": { "content": [{ "type": "text", "text": text }] }
        }))
        .expect("assistant event should serialize");
        assert!(translate(&final_event, &mut state).is_empty());
    }

    #[test]
    fn non_streamed_assistant_text_can_emit_a_question() {
        let mut state = State::default();
        let event = serde_json::to_string(&json!({
            "type": "assistant",
            "message": { "content": [{ "type": "text", "text": question_marker() }] }
        }))
        .expect("assistant event should serialize");
        let events = translate(&event, &mut state);
        assert!(events.iter().any(|event| matches!(event, AgentEvent::Question { .. })));
    }

    #[test]
    fn invalid_question_restores_text_and_reports_notice() {
        let mut state = State::default();
        let raw = format!("{}not-json{}", question::QUESTION_START, question::QUESTION_END);
        let events = stream_text(&mut state, &raw);
        assert!(events
            .iter()
            .any(|event| matches!(event, AgentEvent::TextDelta { text, .. } if text == &raw)));
        assert!(events
            .iter()
            .any(|event| matches!(event, AgentEvent::QuestionInvalid { text } if text == &raw)));
    }

    #[test]
    fn reads_session_and_text_deltas() {
        let mut state = State::default();
        let init = translate(
            r#"{"type":"system","subtype":"init","session_id":"abc"}"#,
            &mut state,
        );
        assert!(matches!(&init[0], AgentEvent::Session { .. }));

        translate(
            r#"{"type":"stream_event","event":{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}}"#,
            &mut state,
        );
        let delta = translate(
            r#"{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"hi"}}}"#,
            &mut state,
        );
        match &delta[0] {
            AgentEvent::TextDelta { text, .. } => assert_eq!(text, "hi"),
            other => panic!("unexpected {other:?}"),
        }
    }

    #[test]
    fn tool_use_and_result_pair_up() {
        let mut state = State::default();
        let start = translate(
            r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"ls"}}]}}"#,
            &mut state,
        );
        assert!(start.iter().any(|e| matches!(e, AgentEvent::ToolStart { title, .. } if title == "Bash")));
        let end = translate(
            r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"ok"}]}}"#,
            &mut state,
        );
        assert!(end.iter().any(|e| matches!(e, AgentEvent::ToolEnd { ok: true, output: Some(text), .. } if text == "ok")));
    }

    #[test]
    fn non_json_lines_become_stderr() {
        let mut state = State::default();
        let events = translate("warning: something", &mut state);
        assert!(matches!(&events[0], AgentEvent::Stderr { .. }));
    }

    #[test]
    fn result_reports_cache_usage_and_cost() {
        let mut state = State::default();
        let events = translate(
            r#"{"type":"result","subtype":"success","is_error":false,"total_cost_usd":0.0125,"usage":{"input_tokens":120,"cache_read_input_tokens":300,"cache_creation_input_tokens":40,"output_tokens":80}}"#,
            &mut state,
        );
        let usage = events
            .iter()
            .find_map(|event| match event {
                AgentEvent::Usage { usage, .. } => Some(usage),
                _ => None,
            })
            .expect("result should include usage");
        assert_eq!(usage.input_tokens, 120);
        assert_eq!(usage.cached_input_tokens, 300);
        assert_eq!(usage.cache_write_input_tokens, 40);
        assert_eq!(usage.output_tokens, 80);
        assert_eq!(usage.reasoning_output_tokens, 0);
        assert_eq!(usage.total_tokens, 540);
        assert_eq!(usage.context_tokens, None);
        assert_eq!(usage.cost_usd, Some(0.0125));
        assert_eq!(usage.context_window, None);
    }

    #[test]
    fn result_reads_context_window_for_current_model() {
        let mut state = State::default();
        translate(
            r#"{"type":"system","subtype":"init","session_id":"abc","model":"claude-sonnet-test"}"#,
            &mut state,
        );
        let events = translate(
            r#"{"type":"result","subtype":"success","is_error":false,"usage":{"input_tokens":120},"modelUsage":{"claude-sonnet-test":{"contextWindow":200000}}}"#,
            &mut state,
        );
        let usage = events
            .iter()
            .find_map(|event| match event {
                AgentEvent::Usage { usage, .. } => Some(usage),
                _ => None,
            })
            .expect("result should include usage");
        assert_eq!(usage.context_window, Some(200_000));
    }

    #[test]
    fn result_ignores_missing_context_window() {
        let mut state = State::with_model(Some("claude-sonnet-test".into()));
        let events = translate(
            r#"{"type":"result","subtype":"success","is_error":false,"usage":{"input_tokens":120}}"#,
            &mut state,
        );
        let usage = events
            .iter()
            .find_map(|event| match event {
                AgentEvent::Usage { usage, .. } => Some(usage),
                _ => None,
            })
            .expect("result should still include usage");
        assert_eq!(usage.context_window, None);
    }

    #[test]
    fn result_ignores_invalid_context_window() {
        let mut state = State::with_model(Some("claude-sonnet-test".into()));
        let events = translate(
            r#"{"type":"result","subtype":"success","is_error":false,"usage":{"input_tokens":120},"modelUsage":{"claude-sonnet-test":{"contextWindow":0}}}"#,
            &mut state,
        );
        let usage = events
            .iter()
            .find_map(|event| match event {
                AgentEvent::Usage { usage, .. } => Some(usage),
                _ => None,
            })
            .expect("result should still include usage");
        assert_eq!(usage.context_window, None);
    }

    #[test]
    fn result_ignores_context_window_for_another_model() {
        let mut state = State::with_model(Some("claude-sonnet-test".into()));
        let events = translate(
            r#"{"type":"result","subtype":"success","is_error":false,"usage":{"input_tokens":120},"modelUsage":{"claude-opus-test":{"contextWindow":200000}}}"#,
            &mut state,
        );
        let usage = events
            .iter()
            .find_map(|event| match event {
                AgentEvent::Usage { usage, .. } => Some(usage),
                _ => None,
            })
            .expect("result should still include usage");
        assert_eq!(usage.context_window, None);
    }

    #[test]
    fn claude_context_tokens_exclude_output_tokens() {
        let mut state = State::with_model(Some("claude-sonnet-test".into()));
        translate(r#"{"type":"stream_event","event":{"type":"message_start","message":{"usage":{"input_tokens":120,"cache_read_input_tokens":300,"cache_creation_input_tokens":40}}}}"#, &mut state);
        let events = translate(
            r#"{"type":"result","subtype":"success","is_error":false,"usage":{"input_tokens":120,"cache_read_input_tokens":300,"cache_creation_input_tokens":40,"output_tokens":80},"modelUsage":{"claude-sonnet-test":{"contextWindow":200000}}}"#,
            &mut state,
        );
        let usage = translate_usage(&events);
        assert_eq!(usage.context_tokens, Some(460));
        assert_eq!(usage.context_window, Some(200_000));
    }

    #[test]
    fn claude_zero_usage_is_valid_when_reported_for_a_message() {
        let mut state = State::default();
        translate(r#"{"type":"stream_event","event":{"type":"message_start","message":{"usage":{"input_tokens":0}}}}"#, &mut state);
        let events = translate(
            r#"{"type":"result","subtype":"success","is_error":false,"usage":{"input_tokens":0,"cache_read_input_tokens":0,"cache_creation_input_tokens":0,"output_tokens":20}}"#,
            &mut state,
        );
        let usage = translate_usage(&events);
        assert_eq!(usage.context_tokens, Some(0));
        assert_eq!(usage.context_window, None);
    }

    #[test]
    fn result_uses_latest_message_context_instead_of_accumulated_tool_loop_input() {
        let mut state = State::with_model(Some("model".into()));
        translate(r#"{"type":"stream_event","event":{"type":"message_start","message":{"usage":{"input_tokens":800}}}}"#, &mut state);
        translate(r#"{"type":"stream_event","event":{"type":"message_start","message":{"usage":{"input_tokens":120,"cache_read_input_tokens":300}}}}"#, &mut state);
        translate(r#"{"type":"stream_event","event":{"type":"message_delta","usage":{"output_tokens":25}}}"#, &mut state);
        let events = translate(r#"{"type":"result","usage":{"input_tokens":5000,"output_tokens":90},"modelUsage":{"model":{"contextWindow":200000}}}"#, &mut state);
        let usage = translate_usage(&events);
        assert_eq!(usage.input_tokens, 5000);
        assert_eq!(usage.context_tokens, Some(420));
        assert_eq!(usage.context_window, Some(200000));
    }

    #[test]
    fn result_keeps_an_explicit_zero_cost() {
        let mut state = State::default();
        let events = translate(
            r#"{"type":"result","subtype":"success","total_cost_usd":0,"usage":{}}"#,
            &mut state,
        );
        let usage = events
            .iter()
            .find_map(|event| match event {
                AgentEvent::Usage { usage, .. } => Some(usage),
                _ => None,
            })
            .expect("result should include usage");
        assert_eq!(usage.cost_usd, Some(0.0));
        assert_eq!(usage.total_tokens, 0);
    }

    #[test]
    fn result_without_usage_or_cost_emits_no_usage_event() {
        let mut state = State::default();
        let events = translate(
            r#"{"type":"result","subtype":"success","is_error":false}"#,
            &mut state,
        );
        assert!(!events
            .iter()
            .any(|event| matches!(event, AgentEvent::Usage { .. })));
    }

    #[test]
    fn empty_usage_without_cost_emits_no_usage_event() {
        let mut state = State::default();
        let events = translate(
            r#"{"type":"result","subtype":"success","is_error":false,"usage":{}}"#,
            &mut state,
        );
        assert!(!events
            .iter()
            .any(|event| matches!(event, AgentEvent::Usage { .. })));
    }
}
