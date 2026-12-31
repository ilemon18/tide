#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(all(target_os = "macos", panic = "abort"))]
compile_error!("macOS requires panic=unwind so Wry can catch WebKit scheme task exceptions");

mod dev_tools;
mod mcp;
mod live_preview;
#[cfg(target_os = "macos")]
mod window_caption;
#[cfg(target_os = "macos")]
mod window_cursor;

mod agent;
mod agent_providers;
mod voice;
mod browser;
mod commands;
mod error;
mod git_menu;
mod i18n;
mod menu_bar;
mod paths;
mod proc;
mod state;
mod toolpath;
// In-app update (check / download / install / startup report), see the module header
mod update;
mod watcher;

#[cfg(target_os = "macos")]
mod dock_menu;
/// Other platforms have no Dock menu; an empty impl keeps the setup call uniform
#[cfg(not(target_os = "macos"))]
mod dock_menu {
    pub fn install(_app: &tauri::AppHandle) {}
}

use std::path::Path;

use state::AppState;
use tauri::{Emitter, Manager, State};

/// Label counter for new windows: per-process increment keeps labels unique
static WINDOW_SEQ: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

/// Windows: keep WebView2 rendering and timers at full speed when the window is covered or loses
/// focus. Chromium pauses an occluded renderer by default, so returning to a covered Tide window
/// replays a burst of layout work and reads as a freeze; background throttle would also delay the
/// watcher's debounce and PTY bookkeeping until the window regains focus. Every window must pass
/// the same arguments as `tauri.conf.json` because WebView2 shares one data directory.
#[cfg(windows)]
pub(crate) const WEBVIEW_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion --disable-background-timer-throttling";

/// Encode a path into the query so CJK chars / spaces / `#` cannot break the URL
fn encode_query(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.as_bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b'/' => {
                out.push(*byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

enum WindowStart<'a> {
    Welcome,
    Project(&'a str),
    // Main session restore or a file already queued for this window.
    RestoreOrOpen,
}

fn create_window(
    app: &tauri::AppHandle,
    label: String,
    start: WindowStart<'_>,
    placement: Option<update::Placement>,
) -> Result<tauri::WebviewWindow, String> {
    let url = match start {
        WindowStart::Welcome => "index.html?welcome".to_owned(),
        WindowStart::Project(target) => format!("index.html?open={}", encode_query(target)),
        WindowStart::RestoreOrOpen => "index.html".to_owned(),
    };
    let url = tauri::WebviewUrl::App(url.into());

    let mut builder = tauri::WebviewWindowBuilder::new(app, label, url)
        .title("Tide")
        .inner_size(1320.0, 840.0)
        .min_inner_size(780.0, 480.0)
        .resizable(true)
        .center();

    // Pass the current theme at build time so the native title bar never flashes the default look
    let settings = commands::theme::read_settings(app);
    if let Some(theme) = commands::theme::native_theme(&settings) {
        builder = builder.theme(Some(theme));
    }

    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .visible(false);

    #[cfg(windows)]
    let builder = builder.additional_browser_args(WEBVIEW_ARGS);

    // Windows / Linux: `titleBarStyle` is macOS-only, and the native title bar would stack on top
    // of the frontend one. Drop native decorations; workspace cards draw the drag areas and caption buttons.
    #[cfg(not(target_os = "macos"))]
    let builder = builder.decorations(false).visible(placement.is_none());

    let window = builder.build().map_err(|e| e.to_string())?;
    if let Some(placement) = placement {
        placement.apply(&window);
        #[cfg(not(target_os = "macos"))]
        window.show().map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    window_caption::show(
        &window,
        settings.sidebar_visible && matches!(start, WindowStart::Project(_)),
    )
    .map_err(|e| e.to_string())?;
    Ok(window)
}

/// Bring a window to the front (restoring it if minimized). false = the label no longer exists
pub(crate) fn focus_window(app: &tauri::AppHandle, label: &str) -> bool {
    let Some(window) = app.get_webview_window(label) else {
        return false;
    };
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    // Same event as a Dock activation: the frontend remounts its sleeping editor documents
    let _ = window.emit("app:shown", ());
    true
}

/// Atomic claim before opening a project: true = the project lives in (or is opening in)
/// another window, which has been focused; the caller must not open a second copy here.
///
/// Dedupe and claim must happen in one call: "check then open" from the frontend leaves a few
/// IPCs in between, so two windows both see "not open" and each opens one.
#[tauri::command]
fn claim_project(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: State<'_, AppState>,
    path: String,
) -> bool {
    let _open = state.begin_open();
    if let Some(label) = state.owner_window_of(Path::new(&path)) {
        if label != window.label() {
            if focus_window(&app, &label) {
                return true;
            }
            // Record exists but the window is gone: treat as unopened and claim again below
            state.release_window(&label);
        }
        // We already hold it (reserved when the window was built via `?open=`): open it here
        return false;
    }
    state.reserve_root(window.label(), Path::new(&path));
    false
}

#[tauri::command]
fn set_caption_navigation(window: tauri::Window, visible: bool) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return window_caption::set_navigation(&window, visible).map_err(|e| e.to_string());
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, visible);
        Ok(())
    }
}

/// Drop the claim: hand the project back on cancel or open failure so other windows can open it
#[tauri::command]
fn release_project_claim(state: State<'_, AppState>, window: tauri::Window, path: String) {
    state.release_pending(window.label(), Path::new(&path));
}

/// Drain file-open requests queued before this window's frontend listener was ready.
#[tauri::command]
fn take_pending_file_opens(state: State<'_, AppState>, window: tauri::Window) -> Vec<String> {
    state.take_file_opens(window.label())
}

/// Drain folder opens queued before this window's startup picked its workspace (macOS cold launch).
#[tauri::command]
fn take_pending_workspace_opens(state: State<'_, AppState>, window: tauri::Window) -> Vec<String> {
    state.take_workspace_opens(window.label())
}

/// Which projects each window has open (for the Dock menu's "Open" group)
pub(crate) fn open_root_paths(app: &tauri::AppHandle) -> Vec<String> {
    app.state::<AppState>()
        .open_roots()
        .into_iter()
        .map(|path| path.to_string_lossy().to_string())
        .collect()
}

/// Next window label: per-process increment keeps it unique
fn next_window_label() -> String {
    let seq = WINDOW_SEQ.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
    format!("win-{}-{seq}", std::process::id())
}

/// Open a project's window: one project per window, focus it if already open.
/// true = no new window, just switched.
pub(crate) fn open_project(app: &tauri::AppHandle, path: &str) -> Result<bool, String> {
    open_project_at(app, path, None)
}

fn open_project_at(
    app: &tauri::AppHandle,
    path: &str,
    placement: Option<update::Placement>,
) -> Result<bool, String> {
    let state = app.state::<AppState>();
    let _open = state.begin_open();
    if let Some(label) = state.owner_window_of(Path::new(path)) {
        if focus_window(app, &label) {
            return Ok(true);
        }
        // Record exists but the window is gone: clear the stale claim and open a new one
        state.release_window(&label);
    }
    let label = next_window_label();
    // Claim before building: the new window needs a few hundred ms to load, and in that gap
    // another window clicking the same project should switch to it, not open another copy
    state.reserve_root(&label, Path::new(path));
    if let Err(e) = create_window(app, label.clone(), WindowStart::Project(path), placement) {
        state.release_window(&label);
        return Err(e);
    }
    Ok(false)
}

/// Blank window: reuse an existing blank one instead of stacking more.
/// `exclude` is the requesting window, which is not itself a reusable blank window.
pub(crate) fn open_empty_window(
    app: &tauri::AppHandle,
    exclude: Option<&str>,
) -> Result<bool, String> {
    let state = app.state::<AppState>();
    let _open = state.begin_open();
    let others: Vec<String> = app
        .webview_windows()
        .into_keys()
        // A browser window has no roots either, but it is not a blank editor window: reusing it
        // would replace the user's page with a project.
        .filter(|label| !label.starts_with(browser::LABEL_PREFIX))
        .filter(|label| Some(label.as_str()) != exclude)
        .collect();
    // A window still opening a project (reserved, not granted) is not reusable as blank
    if let Some(label) = others.iter().find(|label| {
        !state.window_has_roots(label.as_str()) && !state.window_has_pending(label.as_str())
    }) {
        if focus_window(app, label) {
            return Ok(true);
        }
    }
    create_window(app, next_window_label(), WindowStart::Welcome, None)?;
    Ok(false)
}

/// New window: with path, switch to the project if open, else open it in a new window; without
/// path, reuse a blank window. true = no new window, just switched to an existing one.
#[tauri::command(async)]
fn new_window(
    app: tauri::AppHandle,
    window: tauri::Window,
    path: Option<String>,
    fresh_blank: Option<bool>,
    update_index: Option<usize>,
) -> Result<bool, String> {
    let target = path.as_deref().map(str::trim).filter(|p| !p.is_empty());
    let placement = update_index
        .filter(|&index| index > 0 && window.label() == "main")
        .and_then(|index| update::take_placement(&app, index));
    match target {
        Some(target) => open_project_at(&app, target, placement),
        // Several project windows may have been cleared before the update.
        None if fresh_blank == Some(true) => {
            create_window(&app, next_window_label(), WindowStart::Welcome, placement)?;
            Ok(false)
        }
        None => open_empty_window(&app, Some(window.label())),
    }
}

#[tauri::command]
fn hide_application(app: tauri::AppHandle) -> Result<(), String> {
    for window in app.webview_windows().values() {
        voice::cleanup(Some(window.label()));
        let _ = window.emit("app:hidden", ());
    }

    #[cfg(target_os = "macos")]
    app.hide().map_err(|error| error.to_string())?;

    #[cfg(not(target_os = "macos"))]
    for window in app.webview_windows().values() {
        window.hide().map_err(|error| error.to_string())?;
    }

    Ok(())
}

/// Gracefully flush window state, then exit so the RunEvent::Exit handler can reap every child.
#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    for window in app.webview_windows().into_values() {
        let _ = window.close();
    }

    std::thread::spawn(move || {
        // CloseRequested flushes frontend state before destroying each window.
        std::thread::sleep(std::time::Duration::from_millis(350));
        app.exit(0);
    });
}

/// Stable cycle order: the main window first, then secondary windows by creation sequence. Labels are
/// process-local (`win-<pid>-<seq>`), so sorting by the label string is predictable across invocations.
fn window_cycle_key(label: &str) -> (u8, u32, &str) {
    if label == "main" {
        return (0, 0, label);
    }
    if label.starts_with("win-") {
        if let Some(seq) = label
            .rsplit('-')
            .next()
            .and_then(|value| value.parse::<u32>().ok())
        {
            return (1, seq, label);
        }
    }
    (2, 0, label)
}

/// ⌘` / Ctrl+`: bring the next Tide window to the front, wrapping after the last one.
#[tauri::command]
fn cycle_window(app: tauri::AppHandle, window: tauri::Window) -> Result<(), String> {
    // Cycling is a project-window gesture: the agent's browser window stays out of the rotation.
    let mut labels: Vec<String> = app
        .webview_windows()
        .into_keys()
        .filter(|label| !label.starts_with(browser::LABEL_PREFIX))
        .collect();
    labels.sort_by(|a, b| window_cycle_key(a).cmp(&window_cycle_key(b)));
    if labels.is_empty() {
        return Ok(());
    }

    let current = window.label();
    let index = labels
        .iter()
        .position(|label| label == current)
        .unwrap_or(0);
    let next = &labels[(index + 1) % labels.len()];
    if focus_window(&app, next) {
        Ok(())
    } else {
        Err(format!("window not found: {next}"))
    }
}

/// The non-browser window an OS open should target when nothing is open yet: focused, else
/// visible, else the first one (the primary "main" window on a cold launch).
#[cfg(target_os = "macos")]
fn os_open_target_label(app: &tauri::AppHandle) -> Option<String> {
    let windows: Vec<tauri::WebviewWindow> = app
        .webview_windows()
        .into_values()
        .filter(|window| !window.label().starts_with(browser::LABEL_PREFIX))
        .collect();
    windows
        .iter()
        .find(|window| window.is_focused().unwrap_or(false))
        .or_else(|| windows.iter().find(|window| window.is_visible().unwrap_or(false)))
        .or_else(|| windows.first())
        .map(|window| window.label().to_string())
}

/// Forward a second launch to the already running instance:
/// with a path open (or switch to) that project's window, without one focus an existing window.
fn handle_second_instance(app: &tauri::AppHandle, argv: Vec<String>) {
    let target = commands::fs::parse_start_args(argv.into_iter().skip(1));

    if let Some(file) = target.file {
        let state = app.state::<AppState>();
        let label = if let Some(root) = target.roots.first() {
            if let Err(e) = open_project(app, root) {
                eprintln!("[Tide] second launch: opening project failed: {e}");
                return;
            }
            state.owner_window_of(Path::new(root))
        } else {
            let windows: Vec<tauri::WebviewWindow> = app
                .webview_windows()
                .into_values()
                .filter(|window| !window.label().starts_with(browser::LABEL_PREFIX))
                .collect();
            windows
                .iter()
                .find(|window| window.is_focused().unwrap_or(false))
                .or_else(|| windows.iter().find(|window| window.is_visible().unwrap_or(false)))
                .or_else(|| windows.first())
                .map(|window| window.label().to_string())
        };

        let label = match label {
            Some(label) => label,
            None => {
                let label = next_window_label();
                state.queue_file_open(&label, file);
                if let Err(e) = create_window(app, label.clone(), WindowStart::RestoreOrOpen, None)
                {
                    state.release_window(&label);
                    eprintln!("[Tide] second launch: opening a blank window failed: {e}");
                    return;
                }
                return;
            }
        };

        state.queue_file_open(&label, file);
        if let Some(window) = app.get_webview_window(&label) {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
            let _ = window.emit("app:open-file", ());
        }
        return;
    }

    let Some(root) = target.roots.first().cloned() else {
        // No path argument: focus the window the user can see; if none is left, open a blank one
        let windows: Vec<tauri::WebviewWindow> = app
            .webview_windows()
            .into_values()
            // A browser window is not a project window: focusing it would look like Tide opened
            // the project, and it must never be the fallback "anything visible" pick.
            .filter(|w| !w.label().starts_with(browser::LABEL_PREFIX))
            .collect();
        let focus = windows
            .iter()
            .find(|w| w.is_focused().unwrap_or(false))
            .or_else(|| windows.iter().find(|w| w.is_visible().unwrap_or(false)))
            .or_else(|| windows.first())
            .cloned();
        match focus {
            Some(window) => {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            None => {
                let _ = create_window(app, next_window_label(), WindowStart::Welcome, None);
            }
        }
        return;
    };

    if let Err(e) = open_project(app, &root) {
        eprintln!("[Tide] second launch: opening project failed: {e}");
        return;
    }

    // A file was given: the project window is already in front, so hand the file to it
    if let Some(file) = target.file {
        let label = app.state::<AppState>().owner_window_of(Path::new(&root));
        if let Some(window) = label.and_then(|label| app.get_webview_window(&label)) {
            let _ = window.emit("app:open-file", (root, file));
        }
    }
}

// Both File and Window install performClose: by default. Leave the menu actions
// intact, but let workspace shortcuts (including remaps) reach the webview.
#[cfg(target_os = "macos")]
fn sync_close_shortcut(browser: bool) {
    use objc2::{sel, MainThreadMarker};
    use objc2_app_kit::NSApplication;
    use objc2_foundation::NSString;

    let Some(mtm) = MainThreadMarker::new() else { return };
    let Some(menu) = NSApplication::sharedApplication(mtm).mainMenu() else { return };
    for top in menu.itemArray().iter() {
        let Some(submenu) = top.submenu() else { continue };
        for item in submenu.itemArray().iter() {
            if item.action() == Some(sel!(performClose:)) {
                if let Some(key) = close_menu_key(browser, &item.keyEquivalent().to_string()) {
                    item.setKeyEquivalent(&NSString::from_str(key));
                }
            }
        }
    }
}

#[cfg(target_os = "macos")]
fn close_menu_key(browser: bool, current: &str) -> Option<&'static str> {
    match (browser, current) {
        (false, "w") => Some(""),
        (true, "") => Some("w"),
        _ => None,
    }
}

#[cfg(all(test, target_os = "macos"))]
#[test]
fn workspace_owns_cmd_w_but_browser_keeps_native_close() {
    assert_eq!(close_menu_key(false, "w"), Some(""));
    assert_eq!(close_menu_key(false, ""), None);
    assert_eq!(close_menu_key(true, ""), Some("w"));
    assert_eq!(close_menu_key(true, "w"), None);
    assert_eq!(close_menu_key(false, "q"), None);
}

fn main() {
    if let Some(code) = commands::git_environment::credential_askpass() {
        std::process::exit(code);
    }
    if let Some(code) = commands::git_graph_actions::editor_helper() {
        std::process::exit(code);
    }
    tauri::Builder::default()
        // Single instance must register first: a second launch (icon / CLI / file association)
        // is handed to the running process. Otherwise two processes keep separate grant and window
        // tables, and "this project is already open" stops working.
        .plugin(tauri_plugin_single_instance::init(|app, mut argv, cwd| {
            let base = Path::new(&cwd);
            if base.is_absolute() {
                for arg in argv.iter_mut().skip(1) {
                    if !arg.is_empty() && !arg.starts_with('-') && Path::new(arg).is_relative() {
                        *arg = base.join(&*arg).to_string_lossy().into_owned();
                    }
                }
            }
            handle_second_instance(app, argv);
        }))
        .plugin(tauri_plugin_dialog::init())
        // Terminal context menu clipboard: read for paste, write HTML for copy-as-HTML
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(state::AppState::default())
        // Holds the downloaded installer until update_install consumes it
        .manage(update::UpdateState::default())
        .invoke_handler(tauri::generate_handler![
            mcp::mcp_control, mcp::mcp_reply,
            commands::config::config_import_file,
            commands::config::config_import_url,
            commands::config::config_choose_folder,
            commands::config::config_export,
            commands::config::config_recovery,
            commands::runtime::app_memory_bytes,
            commands::file_associations::file_associations,
            commands::file_associations::open_default_apps,
            live_preview::live_start,
            live_preview::live_list,
            live_preview::live_stop,
            live_preview::live_stop_all,
            live_preview::live_open,
            // window
            new_window,
            set_caption_navigation,
            hide_application,
            quit_app,
            cycle_window,
            claim_project,
            release_project_claim,
            // file system
            commands::fs::open_folder,
            commands::fs::close_folder,
            commands::fs::grant_file,
            commands::fs::read_dir,
            commands::fs::resolve_dir_chain,
            commands::fs::read_text_file,
            commands::fs::read_text_page,
            commands::fs::read_image_file,
            commands::fs::read_audio_file,
            commands::fs::stat_file,
            commands::fs::write_text_file,
            commands::fs::write_binary_file,
            commands::fs::create_entry,
            commands::fs::rename_entry,
            commands::fs::delete_entry,
            commands::fs::list_files,
            commands::fs::path_info,
            commands::fs::open_agent_path,
            commands::fs::start_target,
            take_pending_file_opens,
            take_pending_workspace_opens,
            commands::fs::reveal_in_finder,
            // format
            commands::format::format_text,
            commands::format::format_tool_status,
            commands::format::format_tool_info,
            commands::format::format_tool_install,
            commands::format::format_tool_update,
            commands::format::prettier_config,
            // search
            commands::search::search_files,
            commands::search::cancel_search,
            commands::search::replace_in_files,
            commands::search::replace_match,
            // Git blame
            commands::blame::git_blame,
            // Git
            commands::git::git_status,
            commands::git_graph::git_graph_page,
            commands::git_graph::git_graph_detail,
            commands::git_graph::git_graph_files,
            commands::git_graph::git_graph_diff,
            commands::git_graph::git_graph_blame,
            commands::git_graph::git_cancel_read,
            commands::git_graph_actions::git_history_action,
            commands::git_graph_actions::git_checkout_branches,
            commands::git_graph_actions::git_return_preview,
            commands::git_graph_actions::git_reset_return,
            commands::git_graph_actions::git_rebase_plan,
            commands::git_graph_actions::git_rebase_message,
            commands::git_graph_actions::git_execute_rebase,
            commands::git_lines::git_apply_lines,
            commands::git_environment::git_global_options,
            commands::git_environment::git_global_configuration,
            commands::git_environment::git_edit_global_entry,
            commands::git_environment::git_global_identity,
            commands::git_environment::git_set_global_option,
            commands::git_environment::git_authentication,
            commands::git_environment::git_save_credential,
            commands::git_environment::git_test_credential,
            commands::git_environment::git_ssh_info,
            commands::git_environment::git_set_ssh_paths,
            commands::git_repair::git_diagnose,
            commands::git_repair::git_remove_stale_locks,
            git_menu::git_menu_update,
            commands::git::git_diff,
            commands::git::git_diff_full,
            commands::git::git_stage,
            commands::git::git_unstage,
            commands::git::git_discard,
            commands::git::git_discard_changes,
            commands::git::git_remove_files,
            commands::git::git_ignore_files,
            commands::git_ui::git_identity,
            commands::git_ui::git_last_message,
            commands::git_ui::git_force_push,
            commands::git_ui::git_repository_refs,
            commands::git_tags::git_tag_page,
            commands::git_tags::git_tag_sync_preview,
            commands::git_tags::git_tag_sync_execute,
            commands::git_tags::git_create_tag,
            commands::git_tags::git_delete_tags,
            commands::git_tags::git_tag_action,
            commands::git_ui::git_push_selection,
            commands::git_ui::git_delete_selection,
            commands::git_ui::git_fetch_branch,
            commands::git_ui::git_pull_branch,
            commands::git_ui::git_rename_branch,
            commands::git_ui::git_delete_branch,
            commands::git_ui::git_integrate_branch,
            commands::git_ui::git_stash_list,
            commands::git_ui::git_stash_clear,
            commands::git_config::git_preferences,
            commands::git_config::git_project_preferences,
            commands::git_config::git_set_project_preferences,
            commands::git_config::git_set_preferences,
            commands::git_config::git_remotes,
            commands::git_config::git_set_remote,
            commands::git_config::git_remove_remote,
            commands::git_config::git_set_identity,
            commands::project_tools::git_open_remote,
            commands::project_tools::git_open_directory,
            commands::project_tools::git_open_terminal,
            commands::project_tools::git_prepare_config,
            commands::project_tools::project_open_directory,
            commands::project_tools::project_open_terminal,
            commands::git::git_commit,
            commands::git::git_undo_commit,
            commands::git::git_stash,
            commands::git::git_stash_pop,
            commands::git::git_stash_action,
            commands::git::git_stash_count,
            commands::git_actions::git_actions,
            commands::git_actions::git_actions_export,
            commands::git_actions::git_save_actions,
            commands::git_actions::git_action_project_key,
            commands::git_actions::git_action_environments,
            commands::git_actions::git_save_action_environment_variables,
            commands::git_actions::git_action_environments_export,
            commands::git_actions::git_action_environment_revisions,
            commands::git_actions::git_import_action_environments,
            commands::git_actions::git_action_run,
            dev_tools::dev_tool,
            commands::git_actions::agent_verify_run,
            commands::git_actions::agent_verify_stop,
            commands::git::git_reset_all,
            commands::git::git_pull,
            commands::git_assist::git_staged_context,
            commands::git_assist::git_pull_summary,
            commands::git_assist::git_pull_patch,
            commands::git::git_push,
            commands::git::git_fetch,
            commands::git::git_commit_detail,
            commands::git::git_commit_file_diff,
            commands::git::git_working_tree_diff,
            commands::git::git_branches,
            commands::git::git_checkout,
            commands::git::git_branch_create,
            commands::git::git_unmerged,
            commands::git::git_continue,
            commands::git::git_abort,
            commands::git::git_skip,
            commands::git::git_conflict_reset,
            commands::git::git_turn_diff,
            commands::git::git_turn_review_paths,
            commands::git::git_turn_revert,
            commands::git::task::git_task_checkpoint,
            commands::git::task::git_task_review,
            commands::git::task::git_task_revert,
            // terminal
            commands::terminal::pty_open,
            commands::terminal::pty_ack,
            commands::terminal::pty_write,
            commands::terminal::pty_resize,
            commands::terminal::pty_close,
            // agent
            commands::agent::agent_providers,
            commands::agent::agent_models,
            commands::agent::agent_skills,
            commands::agent::agent_send,
            commands::agent::agent_write_blocked,
            commands::agent::agent_menu_bar_queue,
            commands::agent::agent_menu_bar_unqueue,
            commands::agent::agent_menu_bar_remove,
            commands::agent::agent_cancel,
            commands::agent::agent_permission_respond,
            commands::agent::agent_chat_open,
            commands::agent::agent_chat_page,
            commands::agent::agent_chat_apply,
            commands::agent::agent_chat_reset,
            commands::agent::agent_chat_list,
            commands::agent::agent_chat_clone,
            commands::agent::agent_chat_delete,
            commands::agent::agent_chat_delete_all,
            commands::agent::agent_chat_update_meta,
            commands::agent::agent_tabs_save,
            commands::agent::agent_tabs_load,
            commands::agent::agent_secret_set,
            commands::agent::agent_secret_delete,
            commands::agent::agent_secret_has,
            voice::voice_start,
            voice::voice_cancel,
            voice::voice_finish,
            voice::voice_key,
            voice::voice_privacy,
            commands::agent::agent_provider_test,
            commands::agent::agent_model_window,
            // settings / theme persistence
            commands::theme::load_settings,
            commands::theme::save_settings,
            commands::theme::load_session,
            commands::theme::save_session,
            commands::theme::save_open_tabs,
            commands::theme::remember_recent,
            commands::theme::remove_recent,
            commands::theme::add_favorite_files,
            commands::theme::remove_favorite_file,
            commands::theme::delete_favorite_file,
            commands::theme::reveal_favorite_file,
            // agent browser window
            browser::browser_open,
            browser::browser_open_external,
            browser::browser_read,
            browser::browser_inspect,
            commands::timeline::timeline,
            commands::timeline::timeline_commits,
            commands::variants::variant,
            commands::variants::variant_report,
            commands::variants::variant_list,
            commands::variants::variant_draft,
            commands::terminal::local_port,
            browser::browser_close,
            browser::browser_state,
            // in-app update
            update::app_version,
            update::is_debug_build,
            update::update_check,
            update::update_download,
            update::update_install,
            update::update_startup_report,
            update::take_update_windows,
            update::update_open_page,
        ])
        .on_window_event(|window, event| {
            let label = window.label();
            let is_browser = label.starts_with(browser::LABEL_PREFIX);
            #[cfg(target_os = "macos")]
            if matches!(event, tauri::WindowEvent::Focused(true)) {
                sync_close_shortcut(is_browser);
            }
            #[cfg(target_os = "macos")]
            if !is_browser {
                window_caption::on_event(window, event);
            }
            // The menu-bar file rows open in whichever Tide window is in front, even while Tide is
            // in the background; remember the last project window that actually had focus.
            if matches!(event, tauri::WindowEvent::Focused(true)) && !is_browser {
                menu_bar::note_focused_window(label);
            }

            // Close: flush the frontend's debounced settings / session, then really destroy the
            // window (macOS keeps it in the Dock; Windows / Linux quit on the last closed window).
            // Not intercepting this would lose the last edit on Windows when closing right after
            // a settings change.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // A browser window owns no frontend state: nothing to flush, so close it at once.
                // It must not take the "hide on macOS" path either, or its registry entry would
                // outlive the page the user thinks they closed.
                if is_browser {
                    return;
                }
                api.prevent_close();
                voice::cleanup(Some(window.label()));
                let _ = window.emit("app:hidden", ());
                let app = window.app_handle().clone();
                let label = label.to_string();
                std::thread::spawn(move || {
                    // Give the frontend time to send its two flush IPCs
                    std::thread::sleep(std::time::Duration::from_millis(180));
                    if let Some(window) = app.get_webview_window(&label) {
                        let _ = window.destroy();
                    }
                });
            }

            // Window really destroyed (closed a second window, or quit): reap its shells, or the
            // PTY readers keep pushing data and the processes stay alive; also release its workspace
            // grants — the frontend can no longer call close_folder, so not doing it here leaks
            // both directory grants and file watchers.
            if matches!(event, tauri::WindowEvent::Destroyed) {
                voice::cleanup(Some(label));
                let state = window.state::<state::AppState>();
                if is_browser {
                    // Forgetting the window is all that is left: it holds no PTYs or grants.
                    state.browser.clear(label);
                    let _ = window.emit("browser:closed", ());
                    return;
                }
                state.live.stop_matching(Some(label), None);
                state.kill_window_ptys(label);
                commands::git_graph::cancel_matching(&state, Some(label), None);
                state.kill_window_agent_turns(window.app_handle(), label);
                state.release_window(label);
                dev_tools::close(Some(label), None);
                if state.mcp.active() { mcp::changed(window.app_handle()); }
                menu_bar::forget_focused_window(label);
            }
        })
        .setup(|app| {
            mcp::restore(app.handle().clone());
            if let Ok(dir) = app.path().app_log_dir() {
                commands::runtime::install_panic_log(dir);
            }
            update::prepare_startup(app.handle());
            // Expired agent attachments are swept once per launch: no timer, and the cache never
            // grows across sessions the user never pasted anything in.
            commands::fs::prune_attachments(app.handle());
            // Sync native appearance from the persisted theme at startup (title bar / lights /
            // scrollbars)
            let settings = commands::theme::read_settings(&app.handle());
            let theme = commands::theme::native_theme(&settings);
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_theme(theme);
                #[cfg(not(target_os = "macos"))]
                let _ = window.set_decorations(false);
                if let Some(placement) = update::take_placement(app.handle(), 0) {
                    placement.apply(&window);
                }
                #[cfg(target_os = "macos")]
                window_caption::show(&window, settings.sidebar_visible)?;
                #[cfg(not(target_os = "macos"))]
                {
                    let _ = window.show();
                }
                let _ = window.set_focus();
            }
            // Dock context menu (recent projects); setup runs on the main thread, right for AppKit
            dock_menu::install(app.handle());
            menu_bar::install(app.handle());
            git_menu::install(app.handle())?;
            #[cfg(target_os = "macos")]
            sync_close_shortcut(false);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Tide failed to start")
        .run(|app, event| match event {
            // Finder sends file associations as URLs on macOS, not process arguments. Route them
            // through the same per-window queue as second-instance / CLI opens so startup timing
            // cannot lose the selected file before the frontend listener is ready.
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Opened { urls } => {
                let paths = commands::fs::opened_url_paths(urls);
                if !paths.is_empty() {
                    let state = app.state::<state::AppState>();
                    // Cold launch (nothing open or still opening): a folder dropped on the Dock icon
                    // belongs to the window that is starting. Queue it as that window's workspace so
                    // it replaces the restored session instead of stacking a second project window.
                    if state.open_roots().is_empty() && !state.has_pending_open() {
                        let target = commands::fs::parse_start_args(paths.iter().cloned());
                        if !target.roots.is_empty() {
                            if let Some(label) = os_open_target_label(app) {
                                for root in target.roots {
                                    state.queue_workspace_open(&label, root);
                                }
                                if let Some(file) = target.file {
                                    state.queue_file_open(&label, file);
                                }
                                if let Some(window) = app.get_webview_window(&label) {
                                    let _ = window.unminimize();
                                    let _ = window.show();
                                    let _ = window.set_focus();
                                    let _ = window.emit("app:open-workspace", ());
                                }
                                return;
                            }
                        }
                    }
                    let args = std::iter::once("Tide".to_string())
                        .chain(paths)
                        .collect();
                    handle_second_instance(app, args);
                }
            }
            // On exit stop the watchers first, then reap the PTY children
            tauri::RunEvent::Exit => {
                voice::cleanup(None);
                let state = app.state::<state::AppState>();
                state.mcp.stop();
                state.live.stop_matching(None, None);
                state.kill_all_watchers();
                commands::git_graph::cancel_matching(&state, None, None);
                state.kill_all_ptys();
                menu_bar::shutdown(app);
                state.kill_all_agent_turns(app);
                dev_tools::close(None, None);
                state.kill_all_git_actions();
                state.browser.clear_all();
            }
            // Dock icon clicked: only focus a window, no "switch project" prompt
            // (`Reopen` is macOS-only; writing it unconditionally would not compile on
            // Windows / Linux)
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } => {
                // Dock activation brings back the editor, never the agent's browser page.
                let windows: Vec<tauri::WebviewWindow> = app
                    .webview_windows()
                    .into_values()
                    .filter(|w| !w.label().starts_with(browser::LABEL_PREFIX))
                    .collect();
                let target = windows
                    .iter()
                    .find(|w| w.is_focused().unwrap_or(false))
                    .or_else(|| windows.iter().find(|w| w.is_visible().unwrap_or(false)))
                    .or_else(|| windows.first())
                    .cloned();

                match target {
                    Some(window) => {
                        let _ = window.unminimize();
                        let _ = window.show();
                        let _ = window.set_focus();
                        let _ = window.emit("app:shown", ());
                    }
                    None => {
                        // No windows left: open a blank one
                        let _ =
                            create_window(app, "main".to_string(), WindowStart::RestoreOrOpen, None);
                    }
                }
            }
            _ => {}
        });
}
