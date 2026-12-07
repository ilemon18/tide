//! Codex model catalog files.
//!
//! Codex resolves a model's context window from its own built-in catalog. A model served by a custom
//! endpoint is not in it, so Codex substitutes a fixed value and reports it in `token_count` — measured
//! at 258400 for one probe — no matter what the model really accepts. The consequences are visible:
//! the context ring warns long before the relay is full, and Codex compacts far too early.
//!
//! `-c model_context_window` does NOT fix this: probing an out-of-catalog slug returned 258400 for every
//! value tried, while the same flag moved a catalog model from 828400 to 285000. The only override that
//! reaches an unknown model is `model_catalog_json`, a file Codex parses instead of its built-in list.
//!
//! That file replaces the catalog rather than extending it, so the entries Codex will not accept are the
//! problem: a hand-written entry needs a dozen version-specific fields, and a missing one aborts startup
//! with `failed to parse model_catalog_json`. Deriving from the CLI's own entries avoids that coupling —
//! whatever fields this Codex version requires, its own catalog already has them.

use std::path::Path;
use std::process::Command;

use serde_json::{json, Value};

/// Fallback used only when the CLI cannot be asked: a model entry below this is a typo, and a window
/// claimed larger than the model really has makes Codex skip its own compaction and fail mid-turn.
pub const MIN_CONTEXT_WINDOW: u64 = 1_000;

/// Read the CLI's own catalog via `codex debug models`.
///
/// Returns `None` when the CLI is older than the debug command or prints something unexpected: a
/// missing catalog must degrade to "no override" instead of failing the turn.
pub fn builtin_catalog(program: &Path) -> Option<Value> {
    let output = Command::new(program)
        .args(["debug", "models"])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    serde_json::from_slice::<Value>(&output.stdout).ok().filter(|value| {
        value.get("models").and_then(Value::as_array).is_some_and(|models| !models.is_empty())
    })
}

/// Build a catalog that adds `model` with `window` to the CLI's own entries.
///
/// The template entry is copied and only its identity and window change, so every required field this
/// Codex version demands comes from Codex itself. The built-in entries are kept, because a
/// `model_catalog_json` file **replaces** the catalog: dropping them would send every built-in model
/// back to the fallback window (measured: a catalog without `gpt-6.2-sol` returned 258400 for it).
pub fn with_model(builtin: &Value, model: &str, window: u64) -> Option<Value> {
    let models = builtin.get("models").and_then(Value::as_array)?;
    let template = models.iter().find(|entry| {
        entry.get("slug").and_then(Value::as_str).is_some_and(|slug| slug != model)
    })?;
    let mut entry = template.clone();
    let fields = entry.as_object_mut()?;
    fields.insert("slug".into(), json!(model));
    // The display name is only cosmetic, but leaving the template's would mislabel the picker.
    if fields.contains_key("display_name") {
        fields.insert("display_name".into(), json!(model));
    }
    fields.insert("context_window".into(), json!(window));
    // Codex multiplies `context_window` by the entry's effective percentage; a template that capped
    // `max_context_window` below the requested window would clamp it back down.
    if fields.contains_key("max_context_window") {
        fields.insert("max_context_window".into(), json!(window));
    }
    let mut entries: Vec<Value> = models
        .iter()
        .filter(|entry| entry.get("slug").and_then(Value::as_str) != Some(model))
        .cloned()
        .collect();
    entries.push(entry);
    Some(json!({ "models": entries }))
}

/// Whether a configured window is worth generating a catalog for at all.
pub fn is_usable_window(window: Option<u64>) -> Option<u64> {
    window.filter(|value| *value >= MIN_CONTEXT_WINDOW)
}
#[cfg(test)]
mod tests {
    use super::*;

    /// Shaped like `codex debug models`, with the fields the derivation depends on.
    fn builtin() -> Value {
        json!({ "models": [
            { "slug": "builtin-a", "display_name": "Builtin A", "context_window": 272000,
              "max_context_window": 872000, "effective_context_window_percent": 95 },
            { "slug": "builtin-b", "display_name": "Builtin B", "context_window": 500000,
              "max_context_window": 872000, "effective_context_window_percent": 95 }
        ]})
    }

    #[test]
    fn adds_the_model_with_its_own_window_and_keeps_every_builtin() {
        let merged = with_model(&builtin(), "deepseek-v4.1-flash", 1_000_000).expect("catalog");
        let models = merged["models"].as_array().expect("models");
        // Replacing the catalog would send every built-in model back to Codex's fallback window
        assert_eq!(models.len(), 3);
        let added = models.iter().find(|m| m["slug"] == "deepseek-v4.1-flash").expect("entry");
        assert_eq!(added["context_window"], 1_000_000);
        // A template that capped max_context_window would clamp the requested window back down
        assert_eq!(added["max_context_window"], 1_000_000);
        assert_eq!(added["display_name"], "deepseek-v4.1-flash");
        // Fields Codex requires come from its own entry, not a hand-maintained list
        assert_eq!(added["effective_context_window_percent"], 95);
    }

    #[test]
    fn replaces_an_existing_entry_instead_of_duplicating_it() {
        // A user can point a custom endpoint at a model Codex also knows; two entries with one slug
        // would make the window depend on lookup order.
        let merged = with_model(&builtin(), "builtin-a", 400_000).expect("catalog");
        let models = merged["models"].as_array().expect("models");
        assert_eq!(models.len(), 2);
        let entries: Vec<_> = models.iter().filter(|m| m["slug"] == "builtin-a").collect();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0]["context_window"], 400_000);
    }

    #[test]
    fn returns_none_when_there_is_no_template_to_learn_the_shape_from() {
        // An empty or unrecognisable catalog must not produce a file Codex then refuses to parse
        assert!(with_model(&json!({ "models": [] }), "m", 1_000_000).is_none());
        assert!(with_model(&json!({}), "m", 1_000_000).is_none());
        // A catalog holding only this model has no template left
        assert!(with_model(&json!({ "models": [{ "slug": "m" }] }), "m", 1_000_000).is_none());
    }

    #[test]
    fn only_a_plausible_window_is_worth_a_catalog() {
        assert_eq!(is_usable_window(Some(1_000_000)), Some(1_000_000));
        assert_eq!(is_usable_window(Some(MIN_CONTEXT_WINDOW)), Some(MIN_CONTEXT_WINDOW));
        // Below the floor is a typo, and a wrong window makes Codex compact at the wrong time
        assert_eq!(is_usable_window(Some(999)), None);
        assert_eq!(is_usable_window(None), None);
    }
}
