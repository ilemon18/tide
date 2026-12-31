//! Connection test and model metadata lookup for a saved custom provider.
//!
//! The connection test sends the smallest request each protocol accepts and reports what came back,
//! so the settings page can distinguish a bad URL, a bad key and a model that the endpoint does not
//! serve — the three failures that otherwise all surface as "the agent stopped unexpectedly".
//!
//! Model window lookup only reads provider metadata. Neither path runs a turn, touches the workspace
//! or persists anything.

use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

use crate::agent_providers::MAX_TEST_TIMEOUT_SECS;
use crate::commands::theme::CustomProvider;
use crate::error::{AppError, AppResult};

/// Per-request ceiling for model metadata lookup; the button must not hang on a slow relay.
const MODEL_LOOKUP_TIMEOUT_SECS: u64 = 8;

/// What the settings page shows after a test.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeResult {
    pub ok: bool,
    /// HTTP status when a response arrived; absent on transport errors.
    pub status: Option<u16>,
    /// Short provider message, already trimmed to one line.
    pub detail: String,
}

/// Model window found from the CLI catalog or the provider's own metadata endpoint.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelWindowResult {
    /// Raw context window in tokens, when a trusted source reported a usable value.
    pub context_window: Option<u64>,
    /// Explicit endpoint capability; absent differs from an empty list (no effort control).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub efforts: Option<Vec<String>>,
    /// `catalog` for Codex's CLI catalog, `endpoint` for provider metadata.
    pub source: Option<String>,
    /// Empty on success or when a successful response simply lacked the field; transport/HTTP
    /// details otherwise.
    pub detail: String,
}

/// Endpoint the provider's protocol uses, joined to its base URL.
///
/// Claude Code appends `/v1` itself, so its base URL must not carry one; Codex expects the base to
/// include it. `ensure` keeps a pasted `/v1` from producing `/v1/v1`.
fn endpoint(base: &str, cli: &str) -> String {
    let base = base.trim().trim_end_matches('/');
    match cli {
        "codex" => format!("{base}/responses"),
        _ => format!("{base}/v1/messages"),
    }
}

fn one_line(text: &str) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    flat.chars().take(300).collect()
}

/// Pull the provider's own error message out of a JSON body when possible.
fn error_detail(body: &str) -> String {
    if let Ok(value) = serde_json::from_str::<serde_json::Value>(body) {
        for pointer in ["/error/message", "/error", "/message", "/detail"] {
            if let Some(found) = value.pointer(pointer).and_then(|v| v.as_str()) {
                if !found.is_empty() {
                    return one_line(found);
                }
            }
        }
    }
    one_line(body)
}

fn numeric(value: &Value) -> Option<u64> {
    value
        .as_u64()
        .or_else(|| value.as_str()?.trim().parse::<u64>().ok())
}

/// Read only context-window fields, never a reply ceiling such as `max_tokens`.
fn context_window_of(item: &Value) -> Option<u64> {
    const PATHS: &[&str] = &[
        "/context_window",
        "/context_length",
        "/max_input_tokens",
        "/max_context_length",
        "/max_context_tokens",
        "/input_token_limit",
        "/max_model_len",
        "/context_size",
        "/model_info/context_window",
        "/model_info/max_input_tokens",
        "/model_info/context_length",
        "/top_provider/context_length",
        "/limit/context",
    ];
    PATHS.iter().find_map(|path| {
        item.pointer(path)
            .and_then(numeric)
            .filter(|window| crate::agent_providers::valid_context_window(*window))
    })
}

fn item_matches(item: &Value, model: &str) -> bool {
    ["/id", "/model", "/model_name", "/slug", "/model_info/id", "/model_info/key"]
        .iter()
        .any(|path| {
            item.pointer(path)
                .and_then(Value::as_str)
                .is_some_and(|id| id.trim() == model)
        })
}

fn find_model_item<'a>(body: &'a Value, model: &str) -> Option<&'a Value> {
    if item_matches(body, model) { return Some(body); }
    let groups = [
        body.as_array(),
        body.get("data").and_then(Value::as_array),
        body.get("models").and_then(Value::as_array),
        body.pointer("/data/models").and_then(Value::as_array),
        body.pointer("/output/models").and_then(Value::as_array),
    ];
    groups.into_iter().flatten().flatten().find(|item| item_matches(item, model))
}

#[cfg(test)]
fn find_model_window(body: &Value, model: &str) -> Option<u64> {
    find_model_item(body, model).and_then(context_window_of)
}

// A boolean or ordered array must explicitly describe this model; never infer a level from a
// model name, pricing, or "supports_reasoning". The CLI must also be able to send the value.
fn model_efforts_of(item: &Value, cli: &str) -> Option<Vec<String>> {
    if ["/supportsEffort", "/supports_effort"].iter().any(|key| item.pointer(key).and_then(Value::as_bool) == Some(false)) {
        return Some(Vec::new());
    }
    let declared = [
        "/effort/supported_levels", "/reasoning_efforts", "/supported_reasoning_efforts",
        "/supportedReasoningEfforts", "/supportedEffortLevels", "/model_info/reasoning_efforts",
        "/capabilities/supported_reasoning_efforts",
    ].iter().find_map(|path| item.pointer(path).and_then(Value::as_array))?;
    // Codex's app-server ReasoningEffort is an open string. Claude's --effort CLI
    // accepts only these values; only forward explicitly advertised Codex levels.
    let claude_allowed = ["low", "medium", "high", "xhigh", "max"];
    let mut levels = Vec::new();
    for item in declared {
        let Some(level) = item.as_str().or_else(|| item["reasoningEffort"].as_str())
            .or_else(|| item["effort"].as_str()) else { continue; };
        if !level.is_empty() && level.len() <= 64 && (cli != "claude" || claude_allowed.contains(&level))
            && !levels.iter().any(|known| known == level) {
            levels.push(level.to_string());
        }
    }
    Some(levels)
}

/// Metadata endpoints to try, most standard first. Provider-specific paths are appended because
/// some gateways expose the model list outside their chat base (for example Alibaba's `/api/v1`).
fn metadata_urls(base: &str, cli: &str) -> Vec<String> {
    let base = base.trim().trim_end_matches('/');
    if base.is_empty() {
        return Vec::new();
    }
    let root = base.strip_suffix("/v1").unwrap_or(base);
    let origin = base.split_once("://").and_then(|(scheme, rest)| {
        let host = rest.split(['/', '?', '#']).next()?;
        Some(format!("{scheme}://{host}"))
    });
    let mut urls = Vec::new();
    match cli {
        "codex" => {
            urls.push(format!("{base}/models"));
            if !base.ends_with("/v1") {
                urls.push(format!("{base}/v1/models"));
            }
            urls.push(format!("{root}/models"));
            if let Some(origin) = origin.as_deref() {
                if origin.to_ascii_lowercase().contains(".maas.aliyuncs.com") {
                    urls.push(format!("{origin}/api/v1/models"));
                }
            }
            urls.push(format!("{root}/model/info"));
        }
        _ => {
            urls.push(format!("{base}/v1/models?limit=1000"));
            urls.push(format!("{base}/v1/models"));
            urls.push(format!("{base}/models"));
            urls.push(format!("{root}/models"));
        }
    }
    let mut unique = Vec::new();
    for url in urls {
        if !unique.contains(&url) {
            unique.push(url);
        }
    }
    unique
}

fn metadata_request(
    client: &reqwest::Client,
    url: &str,
    provider: &CustomProvider,
    key: Option<&str>,
) -> reqwest::RequestBuilder {
    let mut builder = client.get(url);
    if let Some(key) = key.filter(|_| provider.has_api_key) {
        if provider.cli == "codex" {
            builder = builder.bearer_auth(key);
        } else {
            builder = builder.header("x-api-key", key);
        }
    }
    if provider.cli != "codex" {
        builder = builder.header("anthropic-version", "2023-06-01");
    }
    builder
}

/// Look up one model's context window without running a turn.
///
/// Codex's own catalog is the most trustworthy source and needs no network. Otherwise query the
/// saved endpoint's model metadata, matching the exact model id and reading only context fields.
/// No third-party catalog is contacted; a missing or implausible value leaves manual entry in place.
pub async fn lookup_window(
    provider: &CustomProvider,
    key: Option<String>,
    model: &str,
) -> AppResult<ModelWindowResult> {
    let model = model.trim();
    if model.is_empty() {
        return Err(AppError::c("agent.probeNoModel"));
    }
    if provider.base_url.trim().is_empty() {
        let provider_id = provider.cli.clone();
        let wanted = model.to_string();
        let catalog_model = tauri::async_runtime::spawn_blocking(move || {
            crate::agent::providers::catalog(&provider_id, false).models.into_iter().find(|item| item.id == wanted)
        }).await.ok().flatten();
        if let Some(item) = catalog_model {
            return Ok(ModelWindowResult {
                context_window: item.context_window,
                efforts: Some(item.efforts),
                source: Some("catalog".into()), detail: String::new(),
            });
        }
        return Err(AppError::c("agent.probeNoUrl"));
    }
    if !provider.base_url.trim().to_ascii_lowercase().starts_with("https://") {
        return Err(AppError::c("agent.probeInsecure"));
    }
    let base = crate::agent_providers::base_for_cli(&provider.base_url, &provider.cli);
    let urls = metadata_urls(&base, &provider.cli);
    if urls.is_empty() {
        return Err(AppError::c("agent.probeNoUrl"));
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(MODEL_LOOKUP_TIMEOUT_SECS))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| AppError::p("agent.probeFailed", [("error", e.to_string())]))?;
    let mut saw_success = false;
    let mut last_detail = String::new();
    let mut auth_detail: Option<String> = None;
    for url in urls {
        let request = metadata_request(&client, &url, provider, key.as_deref());
        let response = match request.send().await {
            Ok(response) => response,
            Err(error) => {
                // A transport failure repeats for every URL on the same host.
                return Ok(ModelWindowResult {
                    context_window: None,
                    efforts: None,
                    source: None,
                    detail: one_line(&error.to_string()),
                });
            }
        };
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        if status.is_success() {
            saw_success = true;
            if let Ok(value) = serde_json::from_str::<Value>(&body) {
                if let Some(item) = find_model_item(&value, model) {
                    let discovered_window = context_window_of(item);
                    let discovered_efforts = model_efforts_of(item, &provider.cli);
                    // A successfully matched model supplies authoritative reported fields.
                    // Do not issue unnecessary probes when either field is present.
                    if discovered_window.is_some() || discovered_efforts.is_some() {
                        return Ok(ModelWindowResult {
                            context_window: discovered_window, efforts: discovered_efforts,
                            source: Some("endpoint".into()), detail: String::new(),
                        });
                    }
                }
            }
            continue;
        }
        if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
            if auth_detail.is_none() {
                auth_detail = Some(format!("HTTP {}", status.as_u16()));
            }
            continue;
        }
        last_detail = format!("HTTP {}", status.as_u16());
    }
    Ok(ModelWindowResult {
        context_window: None,
        efforts: None,
        source: None,
        detail: if saw_success {
            String::new()
        } else {
            auth_detail.unwrap_or(last_detail)
        },
    })
}

/// Probe one provider. The key is passed in so the caller decides where it comes from.
/// `only_model` tests one specific model (the per-row test); `None` uses the first enabled one.
pub async fn probe(
    provider: &CustomProvider,
    key: Option<String>,
    only_model: Option<&str>,
) -> AppResult<ProbeResult> {
    if provider.base_url.trim().is_empty() {
        return Err(AppError::c("agent.probeNoUrl"));
    }
    // A saved provider is a proxy endpoint, so a plain http URL is allowed there; refuse it here
    // anyway because a test should never send a key in the clear.
    if !provider.base_url.trim().to_ascii_lowercase().starts_with("https://") {
        return Err(AppError::c("agent.probeInsecure"));
    }
    // A row test names its model; otherwise prefer an entry the user left enabled, since a disabled
    // model would fail for reasons that have nothing to do with the endpoint.
    let model = match only_model.map(str::trim).filter(|id| !id.is_empty()) {
        Some(id) => id.to_string(),
        None => provider
            .models
            .iter()
            .find(|model| model.enabled != Some(false) && !model.id.trim().is_empty())
            .or_else(|| provider.models.first())
            .map(|model| model.id.clone())
            .filter(|id| !id.trim().is_empty())
            .ok_or_else(|| AppError::c("agent.probeNoModel"))?,
    };

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(MAX_TEST_TIMEOUT_SECS))
        .build()
        .map_err(|e| AppError::p("agent.probeFailed", [("error", e.to_string())]))?;
    let base = crate::agent_providers::base_for_cli(&provider.base_url, &provider.cli);
    let url = endpoint(&base, &provider.cli);

    let request = if provider.cli == "codex" {
        let body = serde_json::json!({
            "model": model,
            "input": "ping",
            "max_output_tokens": 16,
        });
        let mut builder = client.post(&url).json(&body);
        if let Some(key) = key.filter(|_| provider.has_api_key) {
            builder = builder.bearer_auth(key);
        }
        builder
    } else {
        let body = serde_json::json!({
            "model": model,
            "max_tokens": 16,
            "messages": [{ "role": "user", "content": "ping" }],
        });
        let mut builder = client
            .post(&url)
            .header("anthropic-version", "2023-06-01")
            .json(&body);
        if let Some(key) = key.filter(|_| provider.has_api_key) {
            builder = builder.header("x-api-key", key);
        }
        builder
    };

    let response = match request.send().await {
        Ok(response) => response,
        Err(error) => {
            // Transport failures (DNS, TLS, timeout) never reach the provider, so report them as-is.
            return Ok(ProbeResult {
                ok: false,
                status: None,
                detail: one_line(&error.to_string()),
            });
        }
    };
    let status = response.status();
    let body = response.text().await.unwrap_or_default();
    if status.is_success() {
        return Ok(ProbeResult { ok: true, status: Some(status.as_u16()), detail: String::new() });
    }
    Ok(ProbeResult {
        ok: false,
        status: Some(status.as_u16()),
        detail: error_detail(&body),
    })
}

#[cfg(test)]
mod tests {
    use super::{endpoint, error_detail, find_model_window, find_model_item, model_efforts_of, metadata_urls, one_line};
    use crate::agent_providers::base_for_cli as normalize_base_for_cli;
    use serde_json::json;

    #[test]
    fn reads_only_exact_model_reported_effort_and_respects_cli_vocabulary() {
        let body = json!({"data":[{"id":"other","effort":{"supported_levels":["ultra"]}},
            {"id":"deepseek","effort":{"supported_levels":["low","high","max","persistent"]}},
            {"id":"mistral","reasoning_efforts":[]},{"id":"unknown","reasoning":true}]});
        let model = find_model_item(&body, "deepseek").unwrap();
        assert_eq!(model_efforts_of(model, "claude").unwrap(), ["low","high","max"]);
        assert_eq!(model_efforts_of(model, "codex").unwrap(), ["low","high","max","persistent"]);
        assert_eq!(model_efforts_of(find_model_item(&body, "mistral").unwrap(), "codex"), Some(vec![]));
        assert_eq!(model_efforts_of(find_model_item(&body, "unknown").unwrap(), "codex"), None);
    }

    #[test]
    fn claude_bases_lose_a_pasted_v1_while_codex_keeps_it() {
        // Claude Code appends /v1 itself; leaving it in produced /v1/v1/messages and a 404.
        assert_eq!(normalize_base_for_cli("https://token.imile.com/v1", "claude"), "https://token.imile.com");
        assert_eq!(normalize_base_for_cli("https://token.imile.com", "claude"), "https://token.imile.com");
        assert_eq!(normalize_base_for_cli("https://api.xiaomimimo.com/anthropic", "claude"), "https://api.xiaomimimo.com/anthropic");
        // Codex expects the versioned base as-is.
        assert_eq!(normalize_base_for_cli("https://token.imile.com/v1", "codex"), "https://token.imile.com/v1");
        assert_eq!(normalize_base_for_cli("https://token.imile.com/v1/", "codex"), "https://token.imile.com/v1");
    }

    #[test]
    fn endpoints_match_each_protocol() {
        assert_eq!(endpoint("https://a.com", "claude"), "https://a.com/v1/messages");
        assert_eq!(endpoint("https://a.com/v1", "codex"), "https://a.com/v1/responses");
    }

    #[test]
    fn provider_errors_are_extracted_and_flattened() {
        assert_eq!(
            error_detail(r#"{"error":{"message":"No available channel for model x"}}"#),
            "No available channel for model x"
        );
        assert_eq!(error_detail(r#"{"error":"Invalid token"}"#), "Invalid token");
        assert_eq!(error_detail("plain text"), "plain text");
        // Whitespace collapses so the row stays one line.
        assert_eq!(one_line("a\n  b\t c"), "a b c");
    }

    #[test]
    fn long_details_are_capped() {
        let long = "x".repeat(500);
        assert_eq!(one_line(&long).chars().count(), 300);
    }

    #[test]
    fn metadata_urls_cover_protocol_and_provider_paths() {
        assert_eq!(
            metadata_urls("https://api.anthropic.com", "claude"),
            vec![
                "https://api.anthropic.com/v1/models?limit=1000",
                "https://api.anthropic.com/v1/models",
                "https://api.anthropic.com/models",
            ]
        );
        assert_eq!(
            metadata_urls("https://token.imile.com/v1", "codex"),
            vec![
                "https://token.imile.com/v1/models",
                "https://token.imile.com/models",
                "https://token.imile.com/model/info",
            ]
        );
        assert_eq!(
            metadata_urls("https://openrouter.ai/api/v1", "codex"),
            vec![
                "https://openrouter.ai/api/v1/models",
                "https://openrouter.ai/api/models",
                "https://openrouter.ai/api/model/info",
            ]
        );
        let alibaba = metadata_urls(
            "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
            "codex",
        );
        assert!(alibaba.contains(
            &"https://token-plan.cn-beijing.maas.aliyuncs.com/api/v1/models".to_string()
        ));
    }

    #[test]
    fn reads_windows_from_known_metadata_shapes() {
        let anthropic = json!({"data":[{"id":"claude-x","max_input_tokens":1000000}]});
        assert_eq!(find_model_window(&anthropic, "claude-x"), Some(1_000_000));
        let deepseek = json!({"data":[{"id":"deepseek-chat","context_window":131072}]});
        assert_eq!(find_model_window(&deepseek, "deepseek-chat"), Some(131_072));
        let openrouter = json!({"data":[{"id":"deepseek/deepseek-chat","context_length":163840}]});
        assert_eq!(find_model_window(&openrouter, "deepseek/deepseek-chat"), Some(163_840));
        let litellm = json!({"data":[{"model_name":"m","model_info":{"id":"m","max_input_tokens":200000}}]});
        assert_eq!(find_model_window(&litellm, "m"), Some(200_000));
        let alibaba = json!({"output":{"models":[{"model":"m","model_info":{"context_window":1000000}}]}});
        assert_eq!(find_model_window(&alibaba, "m"), Some(1_000_000));
        let bare = json!([{"id":"m","context_window":200000}]);
        assert_eq!(find_model_window(&bare, "m"), Some(200_000));
    }

    #[test]
    fn requires_an_exact_model_match_and_plausible_context_field() {
        let body = json!({"data":[
            {"id":"m","max_tokens":64000},
            {"id":"other","context_window":1000000}
        ]});
        assert_eq!(find_model_window(&body, "m"), None);
        let tiny = json!({"data":[{"id":"m","context_window":10}]});
        assert_eq!(find_model_window(&tiny, "m"), None);
        let huge = json!({"data":[{"id":"m","context_window":99000000}]});
        assert_eq!(find_model_window(&huge, "m"), None);
    }
}
