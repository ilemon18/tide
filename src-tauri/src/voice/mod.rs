mod capture;
pub mod provider;
mod transcribe;
use crate::{
    commands::theme::read_settings,
    error::{AppError, AppResult},
};
use parking_lot::Mutex;
use provider::{resolve, Target};
use std::{
    sync::{
        atomic::{AtomicU8, Ordering},
        Arc,
    },
    time::Duration,
};
use tauri::{Emitter, Manager, WebviewWindow};

struct Session {
    owner: String,
    id: String,
    signal: Arc<AtomicU8>,
    cancel: Arc<tokio::sync::Notify>,
    retry: Option<(Target, Vec<u8>)>,
}
static ACTIVE: Mutex<Option<Session>> = Mutex::new(None);
fn stale() -> AppError {
    AppError::c("voice.busy")
}
impl Session {
    fn owns(&self, w: &WebviewWindow, id: &str) -> bool {
        self.owner == w.label() && self.id == id
    }
    fn stop(&self) {
        self.signal.store(2, Ordering::Release);
        self.cancel.notify_one()
    }
}
pub fn cleanup(label: Option<&str>) {
    let mut slot = ACTIVE.lock();
    if slot
        .as_ref()
        .is_some_and(|s| label.is_none() || label == Some(&s.owner))
    {
        if let Some(s) = slot.take() {
            s.stop()
        }
    }
}
fn allowed(window: &WebviewWindow) -> AppResult<()> {
    if window.label() != "main" && !window.label().starts_with("win-") {
        Err(stale())
    } else {
        Ok(())
    }
}
fn target(window: &WebviewWindow, expected: provider::Voice, base: String) -> AppResult<Target> {
    allowed(window)?;
    let t = resolve(read_settings(window.app_handle()))?;
    if t.base != base || t.voice != expected {
        return Err(AppError::c("voice.config"));
    }
    Ok(t)
}

#[tauri::command(async)]
pub fn voice_key(
    window: WebviewWindow,
    expected: provider::Voice,
    base: String,
    key: String,
) -> AppResult<()> {
    target(&window, expected, base)?.save(&key)
}
#[tauri::command]
pub fn voice_cancel(window: WebviewWindow, id: String) {
    let mut slot = ACTIVE.lock();
    if slot.as_ref().is_some_and(|s| s.owns(&window, &id)) {
        if let Some(s) = slot.take() {
            s.stop()
        }
    }
}
#[tauri::command]
pub fn voice_finish(window: WebviewWindow, id: String) {
    if let Some(s) = ACTIVE.lock().as_ref().filter(|s| s.owns(&window, &id)) {
        let _ = s
            .signal
            .compare_exchange(0, 1, Ordering::AcqRel, Ordering::Acquire);
    }
}
#[tauri::command]
pub async fn voice_start(
    window: WebviewWindow,
    id: String,
    expected: provider::Voice,
    base: String,
    retry: bool,
    preview: bool,
) -> AppResult<String> {
    allowed(&window)?;
    let (signal, cancel, previous) = {
        let mut lock = ACTIVE.lock();
        let old = if retry {
            Some(
                lock.as_mut()
                    .filter(|s| s.owns(&window, &id))
                    .and_then(|s| s.retry.take())
                    .ok_or_else(stale)?,
            )
        } else {
            if lock.is_some() {
                return Err(stale());
            }
            None
        };
        let signal = Arc::new(AtomicU8::new(0));
        let cancel = Arc::new(tokio::sync::Notify::new());
        *lock = Some(Session {
            owner: window.label().into(),
            id: id.clone(),
            signal: signal.clone(),
            cancel: cancel.clone(),
            retry: None,
        });
        (signal, cancel, old)
    };
    let mut retain = None;
    let work = async {
        let t = target(&window, expected, base)?;
        let wav = if let Some((prior, bytes)) = previous {
            if prior != t {
                return Err(AppError::c("voice.config"));
            }
            bytes
        } else {
            let w = window.clone();
            let task = id.clone();
            let flag = signal.clone();
            let (tx, mut rx) = tokio::sync::mpsc::channel::<Vec<u8>>(1);
            let mut recording = tauri::async_runtime::spawn_blocking(move || {
                capture::record(w, task, flag, preview.then_some(tx))
            });
            let previews = async {
                while let Some(part) = rx.recv().await {
                    if signal.load(Ordering::Acquire) != 0 {
                        break;
                    }
                    let result = transcribe::send(window.app_handle(), &t, &part, &signal).await;
                    let text = match result {
                        Ok(text) => text.chars().take(512).collect::<String>(),
                        Err(e) if e.code == "voice.silent" => continue,
                        Err(_) => String::new(),
                    };
                    let _ = window.emit_to(
                        window.label(),
                        "voice:progress",
                        serde_json::json!({"id":id,"preview":text}),
                    );
                    if text.is_empty() {
                        break;
                    }
                }
            };
            // Drop any in-flight preview as soon as capture ends.
            tokio::select! {
                biased;
                result = &mut recording => result,
                _ = previews => recording.await,
            }
            .map_err(|_| stale())??
        };
        if signal.load(Ordering::Acquire) == 2 {
            return Err(stale());
        }
        let _ = window.emit_to(
            window.label(),
            "voice:progress",
            serde_json::json!({"id":id,"processing":true}),
        );
        let result = transcribe::send(window.app_handle(), &t, &wav, &signal).await;
        if matches!(&result,Err(e) if matches!(e.code,"voice.network"|"voice.timeout"|"voice.rateLimit")) {
            retain = Some((t, wav))
        }
        result
    };
    let result = tokio::select! {biased; _=cancel.notified()=>Err(stale()),r=work=>r};
    let mut slot = ACTIVE.lock();
    let s = slot
        .as_mut()
        .filter(|s| Arc::ptr_eq(&signal, &s.signal))
        .ok_or_else(stale)?;
    if retain.is_some() {
        s.retry = retain;
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(60)).await;
            let mut slot = ACTIVE.lock();
            if slot
                .as_ref()
                .is_some_and(|s| Arc::ptr_eq(&s.signal, &signal))
            {
                slot.take();
            }
        });
    } else {
        slot.take();
    }
    result
}

#[tauri::command(async)]
pub fn voice_privacy(window: WebviewWindow) -> AppResult<()> {
    allowed(&window)?;
    #[cfg(target_os = "macos")]
    let status = crate::proc::command("open")
        .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")
        .status()?;
    #[cfg(windows)]
    let status = crate::proc::command("rundll32.exe")
        .args([
            "url.dll,FileProtocolHandler",
            "ms-settings:privacy-microphone",
        ])
        .status()?;
    #[cfg(any(windows, target_os = "macos"))]
    if status.success() {
        return Ok(());
    }
    Err(AppError::c("voice.device"))
}
