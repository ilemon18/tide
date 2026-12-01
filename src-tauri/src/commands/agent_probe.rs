//! Connection test for a saved custom provider.
//!
//! Sends the smallest request each protocol accepts and reports what came back, so the settings page
//! can distinguish a bad URL, a bad key and a model that the endpoint does not serve — the three
//! failures that otherwise all surface as "the agent stopped unexpectedly".
//!
//! The request is made by Tide (not by a CLI) purely for diagnosis: it never runs a turn, never
//! touches the workspace and never persists anything.

use std::time::Duration;

use serde::Serialize;

use crate::agent_providers::MAX_TEST_TIMEOUT_SECS;
use crate::commands::theme::CustomProvider;
use crate::error::{AppError, AppResult};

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

/// Strip an existing `/v1` for Claude so a base pasted as `https://host/v1` still resolves.
pub fn normalize_base_for_cli(base: &str, cli: &str) -> String {
    let base = base.trim().trim_end_matches('/');
    if cli == "codex" {
        return base.to_string();
    }
    base.strip_suffix("/v1").unwrap_or(base).to_string()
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
    let url = endpoint(&normalize_base_for_cli(&provider.base_url, &provider.cli), &provider.cli);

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
    use super::{endpoint, error_detail, normalize_base_for_cli, one_line};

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
}