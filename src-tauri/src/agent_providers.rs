//! Custom model providers: validation and process injection.
//!
//! Tide drives the installed CLIs and never speaks HTTP itself, so a saved endpoint only becomes real
//! when a turn spawns: the base URL and key are handed to the child process, which owns the actual
//! protocol. Two rules shape this module:
//!
//! 1. The stored list is untrusted user data (it can be hand-edited or imported), so every field is
//!    normalized here and the URL is restricted to absolute http(s).
//! 2. The API key never enters `settings.json`: it lives in the OS keychain, so config export,
//!    backups and the `settings:changed` broadcast cannot leak it.
//!
//! Codex is configured through `-c` overrides rather than `~/.codex/config.toml`: the user's own
//! config file belongs to them, and writing to it would also leak our key into it.

use serde_json::Value;

use crate::commands::theme::{CustomModel, CustomProvider};

/// Providers kept; mirrors PROVIDER_LIMITS.providers in src/lib/customProviders.ts.
pub const MAX_PROVIDERS: usize = 12;
/// Models per provider; mirrors PROVIDER_LIMITS.models.
pub const MAX_MODELS: usize = 40;
const NAME_CHARS: usize = 60;
const URL_CHARS: usize = 2048;
const MODEL_ID_CHARS: usize = 200;
/// Ceiling for the settings-page connection test; a hanging endpoint must not block the UI.
pub const MAX_TEST_TIMEOUT_SECS: u64 = 20;

fn trimmed(value: &Value, key: &str, max: usize) -> String {
    value
        .get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim()
        .chars()
        .take(max)
        .collect()
}

/// Accept only absolute http(s) URLs; anything else falls back to the CLI's own endpoint.
fn valid_url(value: &str) -> bool {
    if value.is_empty() {
        return true;
    }
    let lower = value.to_ascii_lowercase();
    let scheme_ok = lower.starts_with("https://") || lower.starts_with("http://");
    scheme_ok && value.len() > value.find("//").map_or(0, |at| at + 2)
}

fn normalize_model(value: &Value) -> Option<CustomModel> {
    if !value.is_object() {
        return None;
    }
    let id = trimmed(value, "id", MODEL_ID_CHARS);
    if id.is_empty() {
        return None;
    }
    let label = trimmed(value, "label", NAME_CHARS);
    let efforts = value
        .get("efforts")
        .and_then(Value::as_array)
        .map(|items| {
            let mut list: Vec<String> = Vec::new();
            for item in items {
                let Some(effort) = item.as_str() else { continue };
                let effort = effort.trim().to_string();
                if !effort.is_empty() && !list.contains(&effort) {
                    list.push(effort);
                }
            }
            list
        })
        .filter(|list| !list.is_empty());
    Some(CustomModel {
        id,
        label: (!label.is_empty()).then_some(label),
        efforts,
        enabled: match value.get("enabled").and_then(Value::as_bool) {
            Some(false) => Some(false),
            _ => None,
        },
    })
}

fn normalize_provider(value: &Value, index: usize) -> Option<CustomProvider> {
    if !value.is_object() {
        return None;
    }
    let mut id = trimmed(value, "id", 80);
    if id.is_empty() {
        id = format!("cp-legacy-{index}");
    }
    let name = trimmed(value, "name", NAME_CHARS);
    let mut models: Vec<CustomModel> = Vec::new();
    if let Some(items) = value.get("models").and_then(Value::as_array) {
        for item in items {
            if models.len() >= MAX_MODELS {
                break;
            }
            if let Some(model) = normalize_model(item) {
                // Duplicate ids would make the picker ambiguous; first wins.
                if !models.iter().any(|known| known.id == model.id) {
                    models.push(model);
                }
            }
        }
    }
    let base_url = trimmed(value, "baseUrl", URL_CHARS);
    Some(CustomProvider {
        id: id.clone(),
        // Keep an empty name empty so the frontend can show its own placeholder; filling in the id
        // here would refill a field the user just cleared.
        name,
        cli: match trimmed(value, "cli", 16).as_str() {
            "codex" => "codex".into(),
            _ => "claude".into(),
        },
        enabled: value.get("enabled").and_then(Value::as_bool).unwrap_or(true),
        base_url: if valid_url(&base_url) { base_url } else { String::new() },
        // Only a boolean reaches us; any leaked `apiKey` field is dropped here.
        has_api_key: value.get("hasApiKey").and_then(Value::as_bool).unwrap_or(false),
        wire_api: match trimmed(value, "wireApi", 16).as_str() {
            "chat" => "chat".into(),
            "messages" => "messages".into(),
            _ => "responses".into(),
        },
        models,
    })
}

/// Normalize the whole stored list. Unknown/malformed entries are dropped instead of erroring so a
/// damaged config never blocks startup.
pub fn normalize(value: Value) -> Vec<CustomProvider> {
    let Some(items) = value.as_array() else {
        return Vec::new();
    };
    let mut providers: Vec<CustomProvider> = Vec::new();
    for (index, item) in items.iter().enumerate() {
        if providers.len() >= MAX_PROVIDERS {
            break;
        }
        if let Some(provider) = normalize_provider(item, index) {
            if !providers.iter().any(|known| known.id == provider.id) {
                providers.push(provider);
            }
        }
    }
    providers
}

/// Environment and extra args a saved provider contributes to one spawn.
///
/// Returned as data so it can be unit-tested without creating a process.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Injection {
    /// Environment variables to set on the child.
    pub env: Vec<(String, String)>,
    /// CLI args appended after the provider's own args.
    pub args: Vec<String>,
}

/// Base URL as the CLI expects it: Claude Code appends `/v1` itself, so a pasted suffix would turn
/// into `/v1/v1/messages`. Codex wants the versioned base unchanged.
///
/// One owner for this rule: the settings-page probe reuses it, otherwise a saved `/v1` would test
/// green and still fail on the first turn.
pub fn base_for_cli(base: &str, cli: &str) -> String {
    let base = base.trim().trim_end_matches('/');
    if cli == "codex" {
        return base.to_string();
    }
    base.strip_suffix("/v1").unwrap_or(base).to_string()
}

/// Build the injection for one provider.
///
/// `secret` is the keychain value, if any. An empty secret leaves the CLI on its own auth, which is
/// what a user with an existing `claude login` expects.
pub fn injection(provider: &CustomProvider, secret: Option<&str>) -> Injection {
    let mut injection = Injection::default();
    let key = secret.map(str::trim).filter(|value| !value.is_empty());

    match provider.cli.as_str() {
        "claude" => {
            // Claude Code reads these directly for proxied/third-party endpoints.
            let base = base_for_cli(&provider.base_url, "claude");
            if !base.is_empty() {
                injection.env.push(("ANTHROPIC_BASE_URL".into(), base));
            }
            if let Some(key) = key {
                injection
                    .env
                    .push(("ANTHROPIC_AUTH_TOKEN".into(), key.to_string()));
                // Some proxies reject a stale key from the CLI's own login; make ours authoritative.
                injection.env.push(("ANTHROPIC_API_KEY".into(), key.to_string()));
            }
        }
        _ => {
            // Codex: override via `-c` so ~/.codex/config.toml stays the user's own file.
            let alias = format!("tide_{}", provider.id.replace(|c: char| !c.is_ascii_alphanumeric() && c != '_', "_"));
            injection.args.push("-c".into());
            injection
                .args
                .push(format!("model_provider=\"{alias}\""));
            injection.args.push("-c".into());
            injection
                .args
                .push(format!("model_providers.{alias}.name=\"{}\"", escape_toml(&provider.name)));
            let base = base_for_cli(&provider.base_url, "codex");
            if !base.is_empty() {
                injection.args.push("-c".into());
                injection.args.push(format!(
                    "model_providers.{alias}.base_url=\"{}\"",
                    escape_toml(&base)
                ));
            }
            injection.args.push("-c".into());
            injection.args.push(format!(
                "model_providers.{alias}.wire_api=\"{}\"",
                if provider.wire_api == "chat" { "chat" } else { "responses" }
            ));
            if key.is_some() {
                // The alias uses an explicit key instead of the CLI's ChatGPT login.
                injection.args.push("-c".into());
                injection
                    .args
                    .push(format!("model_providers.{alias}.requires_openai_auth=false"));
                injection.args.push("-c".into());
                injection.args.push(format!("model_providers.{alias}.env_key=\"OPENAI_API_KEY\""));
                injection
                    .env
                    .push(("OPENAI_API_KEY".into(), key.unwrap_or_default().to_string()));
            }
        }
    }
    injection
}

/// Escape a value going into a `-c key="value"` TOML override: backslash and quote only, since the
/// value is already inside a quoted TOML string.
fn escape_toml(value: &str) -> String {
    value.replace('\\', "\\\\").replace('"', "\\\"")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn provider(value: Value) -> CustomProvider {
        normalize(json!([value])).pop().expect("one provider")
    }

    #[test]
    fn normalization_bounds_models_deduplicates_and_fills_defaults() {
        let parsed = provider(json!({
            "id": "cp-1",
            "name": "Company",
            "cli": "codex",
            "baseUrl": "https://api.example.com/v1",
            "models": [
                { "id": "a" }, { "id": "a" }, { "id": "  b  ", "label": "B" }
            ]
        }));
        assert_eq!(parsed.id, "cp-1");
        assert_eq!(parsed.name, "Company");
        assert_eq!(parsed.cli, "codex");
        assert!(parsed.enabled, "missing enabled defaults on");
        assert_eq!(parsed.models.len(), 2, "duplicate ids collapse");
        assert_eq!(parsed.models[1].id, "b");
        assert_eq!(parsed.models[1].label.as_deref(), Some("B"));
    }

    #[test]
    fn base_urls_must_be_absolute_http() {
        for good in ["https://x.com/v1", "http://127.0.0.1:8080/v1", ""] {
            assert!(valid_url(good), "{good} should pass");
        }
        for bad in ["ftp://x.com", "file:///etc/passwd", "//x.com", "x.com", "https://"] {
            assert!(!valid_url(bad), "{bad} should fail");
        }
        // A rejected URL degrades to the CLI's own endpoint rather than blocking the provider.
        let parsed = provider(json!({ "id": "cp", "name": "n", "baseUrl": "file:///x" }));
        assert_eq!(parsed.base_url, "");
    }

    #[test]
    fn a_leaked_api_key_field_is_dropped() {
        let parsed = provider(json!({ "id": "cp", "name": "n", "apiKey": "sk-should-not-survive" }));
        assert!(!parsed.has_api_key);
        let serialized = serde_json::to_string(&parsed).expect("serialize");
        assert!(!serialized.contains("sk-should-not-survive"));
    }

    #[test]
    fn claude_injection_sets_the_anthropic_endpoint_and_token() {
        let mut item = provider(json!({
            "id": "cp-claude", "name": "Proxy", "cli": "claude",
            "baseUrl": "https://proxy.example.com/v1"
        }));
        item.has_api_key = true;
        let injection = injection(&item, Some("sk-test"));
        assert!(injection.args.is_empty(), "Claude takes env only");
        assert_eq!(
            injection.env,
            vec![
                // The /v1 is stripped: Claude Code appends its own.
                ("ANTHROPIC_BASE_URL".into(), "https://proxy.example.com".into()),
                ("ANTHROPIC_AUTH_TOKEN".into(), "sk-test".into()),
                ("ANTHROPIC_API_KEY".into(), "sk-test".into()),
            ]
        );
    }

    #[test]
    fn claude_base_loses_a_pasted_v1_while_codex_keeps_it() {
        // Claude Code appends /v1 itself; leaving it in produced /v1/v1/messages and a 404 that
        // looked like a missing model.
        assert_eq!(base_for_cli("https://token.imile.com/v1", "claude"), "https://token.imile.com");
        assert_eq!(base_for_cli("https://token.imile.com", "claude"), "https://token.imile.com");
        assert_eq!(
            base_for_cli("https://api.xiaomimimo.com/anthropic", "claude"),
            "https://api.xiaomimimo.com/anthropic"
        );
        assert_eq!(base_for_cli("https://token.imile.com/v1", "codex"), "https://token.imile.com/v1");
        assert_eq!(base_for_cli("https://token.imile.com/v1/", "codex"), "https://token.imile.com/v1");
    }

    #[test]
    fn injection_uses_the_normalized_base() {
        let claude = provider(json!({
            "id": "cp", "name": "n", "cli": "claude", "baseUrl": "https://host/v1"
        }));
        let env = injection(&claude, None).env;
        assert_eq!(env, vec![("ANTHROPIC_BASE_URL".into(), "https://host".into())]);

        let codex = provider(json!({
            "id": "cp", "name": "n", "cli": "codex", "baseUrl": "https://host/v1"
        }));
        let args = injection(&codex, None).args;
        assert!(args.iter().any(|a| a == "model_providers.tide_cp.base_url=\"https://host/v1\""));
    }

    #[test]
    fn a_missing_secret_leaves_the_cli_on_its_own_login() {
        let item = provider(json!({ "id": "cp", "name": "n", "cli": "claude" }));
        let injection = injection(&item, None);
        assert!(injection.env.is_empty());
        assert!(injection.args.is_empty());
    }

    #[test]
    fn codex_injection_uses_c_overrides_and_never_auth_env() {
        let item = provider(json!({
            "id": "cp codex", "name": "Company \"Proxy\"", "cli": "codex",
            "baseUrl": "https://api.example.com/v1", "wireApi": "chat"
        }));
        let injection = injection(&item, Some("sk-x"));
        // The alias is TOML-safe even though the id and name are not.
        assert!(injection.args.iter().any(|arg| arg == "model_provider=\"tide_cp_codex\""));
        assert!(injection
            .args
            .iter()
            .any(|arg| arg.contains("model_providers.tide_cp_codex.name=\"Company \\\"Proxy\\\"\"")));
        assert!(injection
            .args
            .iter()
            .any(|arg| arg == "model_providers.tide_cp_codex.wire_api=\"chat\""));
        assert!(injection
            .args
            .iter()
            .any(|arg| arg == "model_providers.tide_cp_codex.requires_openai_auth=false"));
        assert_eq!(injection.env, vec![("OPENAI_API_KEY".into(), "sk-x".into())]);
        // Every `-c` is followed by its value.
        for (index, arg) in injection.args.iter().enumerate() {
            if arg == "-c" {
                assert!(injection.args.get(index + 1).is_some());
            }
        }
    }

    #[test]
    fn codex_without_a_key_keeps_the_native_login() {
        let item = provider(json!({ "id": "cp", "name": "n", "cli": "codex" }));
        let injection = injection(&item, None);
        assert!(injection.env.is_empty());
        assert!(!injection
            .args
            .iter()
            .any(|arg| arg.contains("requires_openai_auth")));
    }

    #[test]
    fn provider_list_is_bounded_and_malformed_entries_are_dropped() {
        let items: Vec<Value> = (0..MAX_PROVIDERS + 5)
            .map(|index| json!({ "id": format!("cp-{index}"), "name": "n" }))
            .collect();
        let parsed = normalize(Value::Array(items));
        assert_eq!(parsed.len(), MAX_PROVIDERS);
        assert!(normalize(json!("nope")).is_empty());
        assert!(normalize(json!([null, 7, "x"])).is_empty());
    }

    #[test]
    fn legacy_entries_without_an_id_stay_usable() {
        let parsed = normalize(json!([{ "name": "Old", "models": [{ "id": "m" }] }]));
        assert_eq!(parsed.len(), 1);
        assert!(parsed[0].id.starts_with("cp-legacy-"));
        assert_eq!(parsed[0].models.len(), 1);
    }
}