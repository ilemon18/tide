use serde::Deserialize;
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    AppHandle, Emitter, Manager, State, Window, Wry,
};

const MENU_ITEMS: &[(&str, &str)] = &[
    ("graph", "Git commit graph"),
    ("separator-1", ""),
    ("pull", "Pull"),
    ("push", "Push"),
    ("fetch", "Fetch"),
    ("separator-2", ""),
    ("sync-tags", "Sync tags"),
    ("apply-previous-stash", "Apply previous stash"),
    ("undo-last-commit", "Undo last commit"),
    ("reset-all", "Reset all"),
    ("separator-3", ""),
    ("stash", "Stash"),
    ("separator-4", ""),
    ("continue", "Continue current operation"),
    ("skip", "Skip current commit"),
    ("abort", "Abort current operation"),
    ("conflicts", "Resolve conflicts"),
    ("separator-5", ""),
    ("settings", "Git settings"),
    ("separator-6", ""),
    ("about", "About"),
];

pub struct GitMenu {
    items: HashMap<String, MenuItem<Wry>>,
    submenu: Submenu<Wry>,
    inserted: Mutex<bool>,
}
pub fn install(app: &AppHandle) -> tauri::Result<()> {
    let submenu = Submenu::new(app, "Git", true)?;
    let mut items = HashMap::new();
    for &(id, title) in MENU_ITEMS {
        if title.is_empty() {
            submenu.append(&PredefinedMenuItem::separator(app)?)?;
            continue;
        }
        let item = MenuItem::with_id(
            app,
            format!("tide-git-{id}"),
            title,
            id == "settings",
            None::<&str>,
        )?;
        submenu.append(&item)?;
        items.insert(id.into(), item);
    }
    let menu = app.menu().map(Ok).unwrap_or_else(|| Menu::default(app))?;
    app.set_menu(menu)?;
    app.manage(GitMenu {
        items,
        submenu,
        inserted: Mutex::new(false),
    });
    app.on_menu_event(|app, event| {
        let id = event.id().as_ref();
        if !id.starts_with("tide-git-") {
            return;
        }
        if let Some(window) = app
            .webview_windows()
            .values()
            // The agent's browser page is never a Git target: it holds no workspace.
            .filter(|window| !window.label().starts_with(crate::browser::LABEL_PREFIX))
            .find(|window| window.is_focused().unwrap_or(false))
        {
            let _ = window.emit("git:menu", id.trim_start_matches("tide-git-"));
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::MENU_ITEMS;

    #[test]
    fn keeps_lock_repair_and_branch_tip_recovery_out_of_the_git_menu() {
        let actions = MENU_ITEMS
            .iter()
            .filter(|(id, _)| !id.starts_with("separator"))
            .map(|(id, _)| *id)
            .collect::<Vec<_>>();
        assert_eq!(
            actions,
            [
                "graph",
                "pull",
                "push",
                "fetch",
                "sync-tags",
                "apply-previous-stash",
                "undo-last-commit",
                "reset-all",
                "stash",
                "continue",
                "skip",
                "abort",
                "conflicts",
                "settings",
                "about",
            ]
        );
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuState {
    pub has_root: bool,
    pub busy: bool,
    pub operation: bool,
    pub can_skip: bool,
    pub conflicts: usize,
    pub has_head: bool,
    pub has_stash: bool,
    pub labels: HashMap<String, String>,
}
#[tauri::command]
pub fn git_menu_update(window: Window, menu: State<'_, GitMenu>, state: MenuState) {
    if !window.is_focused().unwrap_or(false) {
        return;
    }
    if let (Some(native), Ok(mut inserted)) = (window.app_handle().menu(), menu.inserted.lock()) {
        if state.has_root != *inserted {
            let result = if state.has_root {
                native.insert(
                    &menu.submenu,
                    native
                        .items()
                        .map(|items| items.len().saturating_sub(1))
                        .unwrap_or(0),
                )
            } else {
                native.remove(&menu.submenu)
            };
            if result.is_ok() {
                *inserted = state.has_root;
            }
        }
    }
    for (id, item) in &menu.items {
        if let Some(label) = state
            .labels
            .get(id)
            .filter(|label| label.len() <= 256 && !label.is_empty())
        {
            let _ = item.set_text(label);
        }
        let enabled = match id.as_str() {
            "settings" | "graph" | "about" => state.has_root,
            "sync-tags" => state.has_root && !state.busy && !state.operation,
            "apply-previous-stash" => state.has_root && state.has_stash && !state.busy && !state.operation,
            "undo-last-commit" | "reset-all" => state.has_root && state.has_head && !state.busy && !state.operation,
            "continue" => state.has_root && state.operation && !state.busy && state.conflicts == 0,
            "skip" => state.has_root && state.operation && state.can_skip && !state.busy,
            "abort" => state.has_root && state.operation && !state.busy,
            "conflicts" => state.has_root && state.conflicts > 0 && !state.busy,
            _ => state.has_root && !state.busy && !state.operation,
        };
        let _ = item.set_enabled(enabled);
    }
}
