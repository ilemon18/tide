//! macOS menu-bar agent progress.
//!
//! One native `NSStatusItem` stays compact and icon-only: an idle Tide mark, a loading animation
//! while queued or running work exists, and a brief success or alert frame that returns to idle.
//! Clicking it opens a native task menu anchored directly under the status item. The state machine
//! is independent of AppKit and keeps one row per open agent conversation tab from every Tide window;
//! AppKit work is published to the main thread as immutable snapshots. Completed rows remain
//! clickable with their execution duration while their tab is open, then disappear when that tab
//! closes or its window is destroyed.

#[cfg(target_os = "macos")]
use std::cell::{Cell, RefCell};
#[cfg(target_os = "macos")]
use std::sync::atomic::{AtomicBool, Ordering};
use std::collections::{HashMap, VecDeque};
use std::sync::OnceLock;
#[cfg(target_os = "macos")]
use std::time::Duration;
use std::time::Instant;

use parking_lot::Mutex;
use serde::Deserialize;
use tauri::{AppHandle, Manager};

use crate::state::AppState;

pub const SETTLE_DELAY_MS: u64 = 450;
pub const OUTCOME_HOLD_MS: u64 = 1600;
pub const MAX_MENU_TASKS: usize = 8;
/// The menu-bar 常用文件 section shows the most recently edited favorite files.
pub const MAX_MENU_FAVORITE_FILES: usize = 4;
const MAX_SUMMARY_CHARS: usize = 120;
const MAX_PROJECT_CHARS: usize = 160;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MenuBarTaskKey {
    pub owner: String,
    pub chat_id: String,
    pub task_id: String,
    pub run_id: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuBarTaskDisplay {
    #[serde(default)]
    pub id: String,
    pub summary: String,
    pub project_name: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub revision: u64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuBarQueuedTaskRequest {
    pub chat_id: String,
    pub root: String,
    pub provider: String,
    pub menu_bar_task: MenuBarTaskDisplay,
}

#[derive(Clone, Debug)]
pub struct MenuBarTaskInput {
    pub key: MenuBarTaskKey,
    pub revision: u64,
    pub provider: String,
    pub summary: String,
    pub project_name: String,
    pub root: String,
    pub title: String,
}

impl MenuBarTaskInput {
    pub fn from_request(
        owner: &str,
        chat_id: &str,
        run_id: &str,
        root: &str,
        provider: &str,
        fallback_title: Option<&str>,
        display: Option<&MenuBarTaskDisplay>,
    ) -> Self {
        let project_fallback = root
            .trim_end_matches(['/', '\\'])
            .rsplit(['/', '\\'])
            .next()
            .unwrap_or("")
            .to_string();
        let project_name = clean_text(
            display
                .map(|value| value.project_name.as_str())
                .unwrap_or(&project_fallback),
            MAX_PROJECT_CHARS,
        );
        let title = display
            .map(|value| value.title.as_str())
            .filter(|value| !value.trim().is_empty())
            .or(fallback_title)
            .unwrap_or("");
        let fallback_summary = display
            .map(|value| value.summary.as_str())
            .filter(|value| !value.trim().is_empty())
            .unwrap_or(if title.is_empty() {
                &project_name
            } else {
                title
            });
        let summary = clean_text(fallback_summary, MAX_SUMMARY_CHARS);
        let summary = if summary.is_empty() {
            if provider.trim().is_empty() {
                "Agent".to_string()
            } else {
                provider.trim().to_string()
            }
        } else {
            summary
        };
        let task_id = display
            .map(|value| value.id.trim())
            .filter(|value| crate::agent::store::valid_id(value))
            .unwrap_or(run_id)
            .to_string();
        Self {
            key: MenuBarTaskKey {
                owner: owner.to_string(),
                chat_id: chat_id.to_string(),
                task_id,
                run_id: run_id.to_string(),
            },
            revision: display.map_or(0, |value| value.revision),
            provider: clean_text(provider, 64),
            summary,
            project_name: if project_name.is_empty() {
                "·".into()
            } else {
                project_name
            },
            root: root.to_string(),
            title: clean_text(title, MAX_SUMMARY_CHARS),
        }
    }

    pub fn from_queued(
        owner: &str,
        chat_id: &str,
        root: &str,
        provider: &str,
        display: &MenuBarTaskDisplay,
    ) -> Option<Self> {
        let task_id = display.id.trim();
        if !crate::agent::store::valid_id(chat_id) || !crate::agent::store::valid_id(task_id) {
            return None;
        }
        let mut input = Self::from_request(owner, chat_id, "", root, provider, None, Some(display));
        input.key.task_id = task_id.to_string();
        Some(input)
    }
}

fn clean_text(value: &str, max_chars: usize) -> String {
    let mut out = String::new();
    let mut pending_space = false;
    for ch in value.chars() {
        if ch.is_control() && !ch.is_whitespace() {
            continue;
        }
        if ch.is_whitespace() {
            if !out.is_empty() {
                pending_space = true;
            }
            continue;
        }
        if pending_space {
            out.push(' ');
            pending_space = false;
        }
        out.push(ch);
    }
    let mut characters = out.chars();
    let prefix: String = characters
        .by_ref()
        .take(max_chars.saturating_sub(1))
        .collect();
    if characters.next().is_some() {
        if max_chars == 0 {
            String::new()
        } else {
            format!("{prefix}…")
        }
    } else {
        out
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MenuBarTaskOutcome {
    Success,
    Failed,
    Stopped,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MenuBarTaskState {
    Queued,
    Running,
    Settled(MenuBarTaskOutcome),
}

#[derive(Clone, Debug)]
pub struct MenuBarTaskSnapshot {
    pub key: MenuBarTaskKey,
    pub provider: String,
    pub summary: String,
    pub project_name: String,
    pub root: String,
    pub title: String,
    pub state: MenuBarTaskState,
    pub duration_ms: Option<u64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MenuBarPhase {
    Running,
    Success,
    Failure,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MenuBarVisualState {
    Hidden,
    Idle,
    Loading,
    Success,
    Failure,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MenuBarTaskTone {
    Queued,
    Running,
    Completed,
    Failed,
    Stopped,
}

impl MenuBarTaskState {
    pub fn tone(self) -> MenuBarTaskTone {
        match self {
            Self::Queued => MenuBarTaskTone::Queued,
            Self::Running => MenuBarTaskTone::Running,
            Self::Settled(MenuBarTaskOutcome::Success) => MenuBarTaskTone::Completed,
            Self::Settled(MenuBarTaskOutcome::Failed) => MenuBarTaskTone::Failed,
            Self::Settled(MenuBarTaskOutcome::Stopped) => MenuBarTaskTone::Stopped,
        }
    }
}

#[derive(Clone, Debug)]
pub struct MenuBarSnapshot {
    pub enabled: bool,
    pub total: usize,
    pub running: usize,
    pub completed: usize,
    pub remaining: usize,
    pub failed: usize,
    pub stopped: usize,
    pub phase: Option<MenuBarPhase>,
    pub tasks: Vec<MenuBarTaskSnapshot>,
    pub hidden: usize,
}

impl MenuBarSnapshot {
    pub fn visual_state(&self) -> MenuBarVisualState {
        if !self.enabled {
            return MenuBarVisualState::Hidden;
        }
        if self.total == 0 {
            return MenuBarVisualState::Idle;
        }
        if matches!(self.phase, Some(MenuBarPhase::Running))
            || self.running > 0
            || self.remaining > 0
        {
            return MenuBarVisualState::Loading;
        }
        if matches!(self.phase, Some(MenuBarPhase::Failure)) {
            return MenuBarVisualState::Failure;
        }
        if matches!(self.phase, Some(MenuBarPhase::Success)) {
            return MenuBarVisualState::Success;
        }
        MenuBarVisualState::Idle
    }

    pub fn is_visible(&self) -> bool {
        self.visual_state() != MenuBarVisualState::Hidden
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
struct MenuBarTabKey {
    owner: String,
    chat_id: String,
}

impl MenuBarTabKey {
    fn from_input(input: &MenuBarTaskInput) -> Self {
        Self {
            owner: input.key.owner.clone(),
            chat_id: input.key.chat_id.clone(),
        }
    }
}

#[derive(Clone, Debug)]
struct MenuBarRunning {
    input: MenuBarTaskInput,
    started_at: u64,
}

#[derive(Clone, Debug)]
struct MenuBarSettled {
    input: MenuBarTaskInput,
    outcome: MenuBarTaskOutcome,
    duration_ms: u64,
}

#[derive(Clone, Debug)]
struct MenuBarTask {
    tab: MenuBarTabKey,
    order: u64,
    revision: u64,
    queued: VecDeque<MenuBarTaskInput>,
    running: Option<MenuBarRunning>,
    settled: Option<MenuBarSettled>,
}

impl MenuBarTask {
    fn has_live(&self) -> bool {
        self.running.is_some() || !self.queued.is_empty()
    }

    fn is_empty(&self) -> bool {
        self.running.is_none() && self.queued.is_empty() && self.settled.is_none()
    }

    fn state(&self) -> Option<MenuBarTaskState> {
        if self.running.is_some() {
            Some(MenuBarTaskState::Running)
        } else if !self.queued.is_empty() {
            Some(MenuBarTaskState::Queued)
        } else {
            self.settled
                .as_ref()
                .map(|task| MenuBarTaskState::Settled(task.outcome))
        }
    }

    fn display(&self) -> Option<(MenuBarTaskState, &MenuBarTaskInput, Option<u64>)> {
        if let Some(running) = self.running.as_ref() {
            Some((MenuBarTaskState::Running, &running.input, None))
        } else if let Some(input) = self.queued.front() {
            Some((MenuBarTaskState::Queued, input, None))
        } else {
            self.settled.as_ref().map(|task| {
                (
                    MenuBarTaskState::Settled(task.outcome),
                    &task.input,
                    Some(task.duration_ms),
                )
            })
        }
    }
}

#[derive(Clone, Debug)]
enum BatchPhase {
    Running,
    Settling { deadline: u64 },
    Outcome { deadline: u64, success: bool },
}

#[derive(Default)]
pub struct MenuBarModel {
    enabled: bool,
    next_order: u64,
    /// One row per open agent conversation tab (`owner`, `chat_id`).
    rows: Vec<MenuBarTask>,
    /// Transient status-item phase, independent from row lifetime.
    phase: Option<BatchPhase>,
    /// Outcomes in the current live/outcome wave, used only for the status item.
    wave_outcomes: Vec<MenuBarTaskOutcome>,
    /// Last authoritative close revision per tab, retained to reject delayed IPC.
    closed_revisions: HashMap<MenuBarTabKey, u64>,
}

impl MenuBarModel {
    pub fn set_enabled(&mut self, enabled: bool, _now: u64) {
        if self.enabled == enabled {
            return;
        }
        self.enabled = enabled;
        self.wave_outcomes.clear();
        self.phase = if enabled && self.rows.iter().any(MenuBarTask::has_live) {
            Some(BatchPhase::Running)
        } else {
            None
        };
    }

    fn allocate_order(&mut self) -> u64 {
        let order = self.next_order;
        self.next_order = self.next_order.wrapping_add(1);
        order
    }

    fn row_index(&self, tab: &MenuBarTabKey) -> Option<usize> {
        self.rows.iter().position(|row| row.tab == *tab)
    }

    fn accept_revision(&mut self, tab: &MenuBarTabKey, revision: u64) -> bool {
        if let Some(index) = self.row_index(tab) {
            if revision < self.rows[index].revision {
                return false;
            }
            self.rows[index].revision = revision;
            return true;
        }
        if let Some(closed) = self.closed_revisions.get(tab).copied() {
            if revision <= closed {
                return false;
            }
            self.closed_revisions.remove(tab);
        }
        true
    }

    fn begin_work(&mut self) {
        if matches!(self.phase, Some(BatchPhase::Outcome { .. })) {
            self.wave_outcomes.clear();
        }
        self.phase = Some(BatchPhase::Running);
    }

    fn sync_after_removal(&mut self, now: u64) {
        if self.rows.iter().any(MenuBarTask::has_live) {
            self.phase = Some(BatchPhase::Running);
            return;
        }
        match self.phase.clone() {
            Some(BatchPhase::Outcome { .. }) => {}
            Some(BatchPhase::Running) | Some(BatchPhase::Settling { .. })
                if !self.wave_outcomes.is_empty() =>
            {
                self.phase = Some(BatchPhase::Settling {
                    deadline: now.saturating_add(SETTLE_DELAY_MS),
                });
            }
            _ => self.phase = None,
        }
    }

    fn counts(&self) -> (usize, usize, usize, usize, usize) {
        let mut running = 0;
        let mut completed = 0;
        let mut remaining = 0;
        let mut failed = 0;
        let mut stopped = 0;
        for row in &self.rows {
            match row.state() {
                Some(MenuBarTaskState::Queued) => remaining += 1,
                Some(MenuBarTaskState::Running) => running += 1,
                Some(MenuBarTaskState::Settled(MenuBarTaskOutcome::Success)) => completed += 1,
                Some(MenuBarTaskState::Settled(MenuBarTaskOutcome::Failed)) => failed += 1,
                Some(MenuBarTaskState::Settled(MenuBarTaskOutcome::Stopped)) => stopped += 1,
                None => {}
            }
        }
        (running, completed, remaining, failed, stopped)
    }

    pub fn queue(&mut self, input: MenuBarTaskInput, _now: u64) -> bool {
        let tab = MenuBarTabKey::from_input(&input);
        if !self.accept_revision(&tab, input.revision) {
            return false;
        }
        let task_id = input.key.task_id.clone();
        if let Some(index) = self.row_index(&tab) {
            if self.rows[index]
                .running
                .as_ref()
                .is_some_and(|task| task.input.key.task_id == task_id)
                || self.rows[index]
                    .settled
                    .as_ref()
                    .is_some_and(|task| task.input.key.task_id == task_id)
            {
                // A late queue notification must never demote or resurrect started work.
                return false;
            }
            if let Some(existing) = self.rows[index]
                .queued
                .iter_mut()
                .find(|task| task.key.task_id == task_id)
            {
                *existing = input;
                return false;
            }
            if !self.rows[index].has_live() {
                let order = self.allocate_order();
                self.rows[index].order = order;
            }
            self.rows[index].queued.push_back(input);
            self.begin_work();
            return true;
        }
        let order = self.allocate_order();
        let revision = input.revision;
        self.rows.push(MenuBarTask {
            tab,
            order,
            revision,
            queued: VecDeque::from([input]),
            running: None,
            settled: None,
        });
        self.begin_work();
        true
    }

    pub fn start(&mut self, input: MenuBarTaskInput, now: u64) -> bool {
        let tab = MenuBarTabKey::from_input(&input);
        if !self.accept_revision(&tab, input.revision) {
            return false;
        }
        if let Some(index) = self.row_index(&tab) {
            if self.rows[index].running.is_some() {
                return false;
            }
            let task_id = input.key.task_id.clone();
            if let Some(position) = self.rows[index]
                .queued
                .iter()
                .position(|task| task.key.task_id == task_id)
            {
                self.rows[index].queued.remove(position);
            }
            let order = self.allocate_order();
            self.rows[index].order = order;
            self.rows[index].running = Some(MenuBarRunning {
                input,
                started_at: now,
            });
            self.begin_work();
            return true;
        }
        let order = self.allocate_order();
        let revision = input.revision;
        self.rows.push(MenuBarTask {
            tab,
            order,
            revision,
            queued: VecDeque::new(),
            running: Some(MenuBarRunning {
                input,
                started_at: now,
            }),
            settled: None,
        });
        self.begin_work();
        true
    }

    pub fn unqueue(&mut self, owner: &str, chat_id: &str, task_id: &str, now: u64) -> bool {
        let tab = MenuBarTabKey {
            owner: owner.to_string(),
            chat_id: chat_id.to_string(),
        };
        let Some(index) = self.row_index(&tab) else {
            return false;
        };
        let Some(position) = self.rows[index]
            .queued
            .iter()
            .position(|task| task.key.task_id == task_id)
        else {
            return false;
        };
        self.rows[index].queued.remove(position);
        if self.rows[index].is_empty() {
            self.rows.remove(index);
        }
        self.sync_after_removal(now);
        true
    }

    pub fn finish(
        &mut self,
        key: &MenuBarTaskKey,
        outcome: MenuBarTaskOutcome,
        duration_ms: Option<u64>,
        now: u64,
    ) -> bool {
        let tab = MenuBarTabKey {
            owner: key.owner.clone(),
            chat_id: key.chat_id.clone(),
        };
        let Some(index) = self.row_index(&tab) else {
            return false;
        };
        let matches = self.rows[index].running.as_ref().is_some_and(|task| {
            task.input.key.owner == key.owner
                && task.input.key.chat_id == key.chat_id
                && task.input.key.task_id == key.task_id
                && task.input.key.run_id == key.run_id
        });
        if !matches {
            return false;
        }
        let Some(running) = self.rows[index].running.take() else {
            return false;
        };
        let duration_ms = duration_ms.unwrap_or_else(|| now.saturating_sub(running.started_at));
        self.rows[index].settled = Some(MenuBarSettled {
            input: running.input,
            outcome,
            duration_ms,
        });
        self.wave_outcomes.push(outcome);
        if self.rows.iter().any(MenuBarTask::has_live) {
            self.phase = Some(BatchPhase::Running);
        } else {
            self.phase = Some(BatchPhase::Settling {
                deadline: now.saturating_add(SETTLE_DELAY_MS),
            });
        }
        true
    }

    pub fn advance(&mut self, now: u64) {
        if !self.enabled {
            return;
        }
        let has_live = self.rows.iter().any(MenuBarTask::has_live);
        match self.phase.clone() {
            Some(BatchPhase::Running) if has_live => {}
            Some(BatchPhase::Running) if !self.wave_outcomes.is_empty() => {
                self.phase = Some(BatchPhase::Settling {
                    deadline: now.saturating_add(SETTLE_DELAY_MS),
                });
            }
            Some(BatchPhase::Running) => self.phase = None,
            Some(BatchPhase::Settling { deadline }) if now >= deadline => {
                if self.wave_outcomes.is_empty() {
                    self.phase = None;
                } else {
                    self.phase = Some(BatchPhase::Outcome {
                        deadline: now.saturating_add(OUTCOME_HOLD_MS),
                        success: self
                            .wave_outcomes
                            .iter()
                            .all(|outcome| *outcome == MenuBarTaskOutcome::Success),
                    });
                }
            }
            Some(BatchPhase::Outcome { deadline, .. }) if now >= deadline => {
                self.phase = None;
                self.wave_outcomes.clear();
            }
            _ => {}
        }
    }

    pub fn next_deadline(&self) -> Option<u64> {
        if !self.enabled {
            return None;
        }
        match self.phase.as_ref()? {
            BatchPhase::Running => None,
            BatchPhase::Settling { deadline } | BatchPhase::Outcome { deadline, .. } => {
                Some(*deadline)
            }
        }
    }

    pub fn clear(&mut self) {
        self.enabled = false;
        self.rows.clear();
        self.phase = None;
        self.wave_outcomes.clear();
        self.closed_revisions.clear();
        self.next_order = 0;
    }

    pub fn remove_chat(
        &mut self,
        owner: &str,
        chat_id: &str,
        revision: u64,
        now: u64,
    ) -> bool {
        let tab = MenuBarTabKey {
            owner: owner.to_string(),
            chat_id: chat_id.to_string(),
        };
        let Some(index) = self.row_index(&tab) else {
            if revision > 0 {
                self.closed_revisions
                    .entry(tab)
                    .and_modify(|closed| *closed = (*closed).max(revision))
                    .or_insert(revision);
            }
            return false;
        };
        if revision < self.rows[index].revision {
            return false;
        }
        let applied_revision = self.rows[index].revision.max(revision);
        self.rows.remove(index);
        if applied_revision > 0 {
            self.closed_revisions.insert(tab, applied_revision);
        }
        self.sync_after_removal(now);
        true
    }

    pub fn remove_owner(&mut self, owner: &str, now: u64) {
        self.rows.retain(|row| row.tab.owner != owner);
        self.closed_revisions
            .retain(|tab, _| tab.owner != owner);
        self.sync_after_removal(now);
    }

    pub fn snapshot(&self) -> MenuBarSnapshot {
        if !self.enabled {
            return MenuBarSnapshot {
                enabled: false,
                total: 0,
                running: 0,
                completed: 0,
                remaining: 0,
                failed: 0,
                stopped: 0,
                phase: None,
                tasks: Vec::new(),
                hidden: 0,
            };
        }
        let (running, completed, remaining, failed, stopped) = self.counts();
        let total = self.rows.len();
        let phase = self.phase.as_ref().map(|phase| match phase {
            BatchPhase::Running | BatchPhase::Settling { .. } => MenuBarPhase::Running,
            BatchPhase::Outcome { success: true, .. } => MenuBarPhase::Success,
            BatchPhase::Outcome { success: false, .. } => MenuBarPhase::Failure,
        });
        let tasks = menu_tasks(&self.rows);
        MenuBarSnapshot {
            enabled: self.enabled,
            total,
            running,
            completed,
            remaining,
            failed,
            stopped,
            phase,
            hidden: total.saturating_sub(tasks.len()),
            tasks,
        }
    }
}

fn menu_tasks(rows: &[MenuBarTask]) -> Vec<MenuBarTaskSnapshot> {
    let mut all: Vec<&MenuBarTask> = rows.iter().collect();
    all.sort_by_key(|task| task.order);
    let mut selected: Vec<&MenuBarTask> = all
        .iter()
        .copied()
        .filter(|task| task.state() == Some(MenuBarTaskState::Running))
        .take(MAX_MENU_TASKS)
        .collect();
    let queued_slots = MAX_MENU_TASKS.saturating_sub(selected.len());
    selected.extend(
        all.iter()
            .copied()
            .filter(|task| task.state() == Some(MenuBarTaskState::Queued))
            .take(queued_slots),
    );
    let settled_slots = MAX_MENU_TASKS.saturating_sub(selected.len());
    selected.extend(
        all.iter()
            .copied()
            .filter(|task| matches!(task.state(), Some(MenuBarTaskState::Settled(_))))
            .rev()
            .take(settled_slots),
    );
    selected.sort_by_key(|task| task.order);
    selected
        .into_iter()
        .filter_map(|task| {
            let (state, input, duration_ms) = task.display()?;
            Some(MenuBarTaskSnapshot {
                key: input.key.clone(),
                provider: input.provider.clone(),
                summary: input.summary.clone(),
                project_name: input.project_name.clone(),
                root: input.root.clone(),
                title: input.title.clone(),
                state,
                duration_ms,
            })
        })
        .collect()
}

fn origin() -> Instant {
    static ORIGIN: OnceLock<Instant> = OnceLock::new();
    *ORIGIN.get_or_init(Instant::now)
}

pub fn now_ms() -> u64 {
    origin().elapsed().as_millis().min(u64::MAX as u128) as u64
}

#[cfg(target_os = "macos")]
fn pump(app: &AppHandle) -> Option<u64> {
    let state = app.state::<AppState>();
    let now = now_ms();
    let (snapshot, next) = {
        let mut model = state.menu_bar.lock();
        model.advance(now);
        (model.snapshot(), model.next_deadline())
    };
    publish(app, snapshot);
    next
}

fn publish(app: &AppHandle, snapshot: MenuBarSnapshot) {
    #[cfg(target_os = "macos")]
    {
        let pending = PENDING_PUBLISH.get_or_init(|| Mutex::new(None));
        *pending.lock() = Some(snapshot);
        schedule_publish(app);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, snapshot);
    }
}

#[cfg(target_os = "macos")]
static PENDING_PUBLISH: OnceLock<Mutex<Option<MenuBarSnapshot>>> = OnceLock::new();
#[cfg(target_os = "macos")]
static PUBLISH_SCHEDULED: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "macos")]
fn schedule_publish(app: &AppHandle) {
    if PUBLISH_SCHEDULED
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    let app = app.clone();
    if app
        .run_on_main_thread(move || loop {
            let pending = PENDING_PUBLISH.get_or_init(|| Mutex::new(None));
            let next = pending.lock().take();
            if let Some(snapshot) = next {
                macos::sync_status_item(&snapshot);
                continue;
            }
            PUBLISH_SCHEDULED.store(false, Ordering::Release);
            let raced = pending.lock().is_some()
                && PUBLISH_SCHEDULED
                    .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
                    .is_ok();
            if raced {
                continue;
            }
            break;
        })
        .is_err()
    {
        PUBLISH_SCHEDULED.store(false, Ordering::Release);
    }
}

#[cfg(target_os = "macos")]
fn ensure_clock(app: &AppHandle) {
    let state = app.state::<AppState>();
    let now = now_ms();
    let deadline = {
        let mut model = state.menu_bar.lock();
        model.advance(now);
        model.next_deadline()
    };
    if deadline.is_none() {
        return;
    }
    if state
        .menu_bar_clock
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    let worker = app.clone();
    std::thread::spawn(move || {
        loop {
            let wait = {
                let state = worker.state::<AppState>();
                let now = now_ms();
                let mut model = state.menu_bar.lock();
                model.advance(now);
                model
                    .next_deadline()
                    .map(|deadline| deadline.saturating_sub(now))
            };
            let Some(wait) = wait else {
                break;
            };
            std::thread::sleep(Duration::from_millis(wait.max(1)));
            if pump(&worker).is_none() {
                break;
            }
        }
        let state = worker.state::<AppState>();
        state.menu_bar_clock.store(false, Ordering::Release);
        let now = now_ms();
        let remaining = {
            let mut model = state.menu_bar.lock();
            model.advance(now);
            model.next_deadline()
        };
        if remaining.is_some() {
            ensure_clock(&worker);
        }
    });
}

fn update(app: &AppHandle, change: impl FnOnce(&mut MenuBarModel, u64)) {
    let state = app.state::<AppState>();
    let now = now_ms();
    let (snapshot, next) = {
        let mut model = state.menu_bar.lock();
        change(&mut model, now);
        model.advance(now);
        (model.snapshot(), model.next_deadline())
    };
    publish(app, snapshot);
    #[cfg(target_os = "macos")]
    if next.is_some() {
        ensure_clock(app);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (state, next);
}

pub fn install(app: &AppHandle) {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
    }
    #[cfg(target_os = "macos")]
    {
        macos::install(app);
        let settings = crate::commands::theme::read_settings(app);
        sync_enabled(
            app,
            settings.agent_enabled && settings.agent_menu_bar_progress,
        );
    }
}

pub fn sync_enabled(app: &AppHandle, enabled: bool) {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, enabled);
    }
    #[cfg(target_os = "macos")]
    update(app, |model, now| model.set_enabled(enabled, now));
}

pub fn task_queued(app: &AppHandle, input: MenuBarTaskInput) {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, input);
    }
    #[cfg(target_os = "macos")]
    update(app, |model, now| {
        let _ = model.queue(input, now);
    });
}

pub fn task_unqueued(app: &AppHandle, owner: &str, chat_id: &str, task_id: &str) {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, owner, chat_id, task_id);
    }
    #[cfg(target_os = "macos")]
    update(app, |model, now| {
        let _ = model.unqueue(owner, chat_id, task_id, now);
    });
}

pub fn task_started(app: &AppHandle, input: MenuBarTaskInput) {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, input);
    }
    #[cfg(target_os = "macos")]
    update(app, |model, now| {
        let _ = model.start(input, now);
    });
}

pub fn task_finished(
    app: &AppHandle,
    key: &MenuBarTaskKey,
    outcome: MenuBarTaskOutcome,
    duration_ms: Option<u64>,
) {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, key, outcome, duration_ms);
    }
    #[cfg(target_os = "macos")]
    update(app, |model, now| {
        let _ = model.finish(key, outcome, duration_ms, now);
    });
}

pub fn task_removed(app: &AppHandle, owner: &str, chat_id: &str, revision: u64) {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, owner, chat_id, revision);
    }
    #[cfg(target_os = "macos")]
    update(app, |model, now| {
        let _ = model.remove_chat(owner, chat_id, revision, now);
    });
}

pub fn owner_removed(app: &AppHandle, owner: &str) {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, owner);
    }
    #[cfg(target_os = "macos")]
    update(app, |model, now| model.remove_owner(owner, now));
}

pub fn shutdown(app: &AppHandle) {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
    }
    #[cfg(target_os = "macos")]
    update(app, |model, _now| model.clear());
}

pub fn snapshot(app: &AppHandle) -> MenuBarSnapshot {
    let state = app.state::<AppState>();
    let now = now_ms();
    let mut model = state.menu_bar.lock();
    model.advance(now);
    model.snapshot()
}

pub type SharedMenuBarModel = Mutex<MenuBarModel>;

/// Pick the `limit` favorite files edited most recently (newest on-disk modification time first).
/// Missing or unreadable favorites are skipped; equal timestamps keep the session order, which is
/// most recently added first. The macOS menu reads the same session favorites as the status-bar
/// 常用文件 picker, so the two lists can never drift apart.
#[allow(dead_code)] // macOS-only menu section; tests cover the selection on every host
pub fn select_recent_favorites(
    favorites: &[crate::commands::theme::FavoriteFile],
    limit: usize,
    modified: impl Fn(&std::path::Path) -> Option<std::time::SystemTime>,
) -> Vec<crate::commands::theme::FavoriteFile> {
    let mut rows: Vec<(std::time::SystemTime, crate::commands::theme::FavoriteFile)> = favorites
        .iter()
        .filter_map(|favorite| {
            let edited = modified(std::path::Path::new(&favorite.path))?;
            Some((edited, favorite.clone()))
        })
        .collect();
    rows.sort_by(|a, b| b.0.cmp(&a.0));
    rows.truncate(limit);
    rows.into_iter().map(|(_, favorite)| favorite).collect()
}

/// A live Tide window as seen when a menu-bar file row is clicked.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WindowCandidate {
    pub label: String,
    pub focused: bool,
    pub visible: bool,
    pub minimized: bool,
}

/// Where a menu-bar file click opens: the frontmost Tide window at click time. The key window wins;
/// otherwise the window that last had focus (Tide may be in the background while its status menu is
/// open), then any other visible non-minimized window.
#[allow(dead_code)] // macOS-only menu section; tests cover the choice on every host
pub fn pick_frontmost_window(
    windows: &[WindowCandidate],
    last_focused: Option<&str>,
) -> Option<String> {
    let mut ordered: Vec<&WindowCandidate> = windows.iter().collect();
    ordered.sort_by(|a, b| a.label.cmp(&b.label));
    if let Some(window) = ordered.iter().find(|window| window.focused) {
        return Some(window.label.clone());
    }
    if let Some(last) = last_focused {
        if let Some(window) = ordered.iter().find(|window| window.label == last && !window.minimized) {
            return Some(window.label.clone());
        }
    }
    if let Some(window) = ordered.iter().find(|window| window.visible && !window.minimized) {
        return Some(window.label.clone());
    }
    if let Some(last) = last_focused {
        if let Some(window) = ordered.iter().find(|window| window.label == last) {
            return Some(window.label.clone());
        }
    }
    ordered.first().map(|window| window.label.clone())
}

/// Last Tide project window that received focus. The status menu itself can open while Tide is in
/// the background, when no webview window reports focus.
static LAST_FOCUSED_WINDOW: Mutex<Option<String>> = Mutex::new(None);

#[allow(dead_code)] // called from the window event handler on every platform
pub fn note_focused_window(label: &str) {
    *LAST_FOCUSED_WINDOW.lock() = Some(label.to_string());
}

#[allow(dead_code)] // called from the window event handler on every platform
pub fn forget_focused_window(label: &str) {
    let mut last = LAST_FOCUSED_WINDOW.lock();
    if last.as_deref() == Some(label) {
        *last = None;
    }
}

#[allow(dead_code)] // macOS-only menu section; tests cover the selection on every host
pub fn current_window_candidates(app: &AppHandle) -> Vec<WindowCandidate> {
    app.webview_windows()
        .into_iter()
        .filter(|(label, _)| !label.starts_with(crate::browser::LABEL_PREFIX))
        .map(|(label, window)| WindowCandidate {
            focused: window.is_focused().unwrap_or(false),
            visible: window.is_visible().unwrap_or(false),
            minimized: window.is_minimized().unwrap_or(false),
            label,
        })
        .collect()
}

#[allow(dead_code)] // macOS-only menu section
fn frontmost_window_label(app: &AppHandle) -> Option<String> {
    let windows = current_window_candidates(app);
    let last = LAST_FOCUSED_WINDOW.lock().clone();
    pick_frontmost_window(&windows, last.as_deref())
}

/// Compact elapsed duration used by the agent transcript. Keep in sync with `src/lib/agentDuration.ts`.
pub fn format_agent_duration(duration_ms: u64) -> String {
    let seconds = duration_ms / 1000;
    let hours = seconds / 3600;
    let minutes = (seconds % 3600) / 60;
    let rest = seconds % 60;
    if hours > 0 {
        format!("{hours}h {minutes:02}m {rest:02}s")
    } else if minutes > 0 {
        format!("{minutes}m {rest:02}s")
    } else {
        format!("{rest}s")
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use super::*;
    use serde::Serialize;
    use crate::i18n::Strings;
    use crate::menu_bar::{
        MenuBarSnapshot, MenuBarTaskOutcome, MenuBarTaskState, MenuBarTaskTone, MenuBarVisualState,
    };
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, ProtocolObject};
    use objc2::{define_class, msg_send, sel, AnyThread, MainThreadMarker, MainThreadOnly};
    use objc2_app_kit::{
        NSCellImagePosition, NSColor, NSFont, NSFontAttributeName, NSForegroundColorAttributeName,
        NSImage, NSImageScaling, NSMenu, NSMenuDelegate, NSMenuItem, NSMutableParagraphStyle,
        NSParagraphStyleAttributeName, NSStatusBar, NSStatusBarButton, NSStatusItem,
        NSStringDrawing, NSTextAlignment, NSTextTab, NSWorkspace,
    };
    use objc2_foundation::{
        NSArray, NSAttributedString, NSAttributedStringKey, NSData, NSDictionary,
        NSMutableAttributedString, NSNumber, NSObject, NSRange, NSRunLoop, NSRunLoopCommonModes,
        NSSize, NSString, NSTimer,
    };
    use objc2_quartz_core::{
        CABasicAnimation, CAMediaTiming, CAMediaTimingFunction,
        kCAMediaTimingFunctionEaseInEaseOut,
    };
    use tauri::{Emitter, Manager};

    const TASK_SUMMARY_WIDTH: f64 = 90.0;
    const TASK_PROJECT_WIDTH: f64 = 76.0;
    const TASK_STATUS_MIN_WIDTH: f64 = 52.0;
    const TASK_STATUS_MAX_WIDTH: f64 = 96.0;
    const TASK_DURATION_MIN_WIDTH: f64 = 40.0;
    const TASK_DURATION_MAX_WIDTH: f64 = 64.0;
    const TASK_OUTCOME_SEPARATOR: &str = " · ";
    const TASK_COLUMN_GAP: f64 = 8.0;
    const STATUS_ICON_SIZE: f64 = 20.0;
    // Mirrored menu bars copy status-item images rather than a CA layer animation, so Loading
    // advances pre-rendered template frames on the item itself to keep every display in sync.
    const LOADING_FRAME_COUNT: usize = 16;
    const LOADING_FRAME_INTERVAL_MS: u64 = 80;
    const LOADING_FRAME_INTERVAL_SECS: f64 = LOADING_FRAME_INTERVAL_MS as f64 / 1000.0;
    const LOADING_FRAME_BYTES: [&[u8]; LOADING_FRAME_COUNT] = [
        include_bytes!("../../assets/status-bar/tide-loading-template.png"),
        include_bytes!("../../assets/status-bar/tide-loading-01-template.png"),
        include_bytes!("../../assets/status-bar/tide-loading-02-template.png"),
        include_bytes!("../../assets/status-bar/tide-loading-03-template.png"),
        include_bytes!("../../assets/status-bar/tide-loading-04-template.png"),
        include_bytes!("../../assets/status-bar/tide-loading-05-template.png"),
        include_bytes!("../../assets/status-bar/tide-loading-06-template.png"),
        include_bytes!("../../assets/status-bar/tide-loading-07-template.png"),
        include_bytes!("../../assets/status-bar/tide-loading-08-template.png"),
        include_bytes!("../../assets/status-bar/tide-loading-09-template.png"),
        include_bytes!("../../assets/status-bar/tide-loading-10-template.png"),
        include_bytes!("../../assets/status-bar/tide-loading-11-template.png"),
        include_bytes!("../../assets/status-bar/tide-loading-12-template.png"),
        include_bytes!("../../assets/status-bar/tide-loading-13-template.png"),
        include_bytes!("../../assets/status-bar/tide-loading-14-template.png"),
        include_bytes!("../../assets/status-bar/tide-loading-15-template.png"),
    ];
    const STATE_REVEAL_DURATION: f64 = 0.22;

    #[derive(Clone, Debug)]
    struct TaskTarget {
        owner: String,
        chat_id: String,
        root: String,
        title: String,
    }

    /// Click target stored for each open-window / favorite-file menu row.
    #[derive(Clone, Debug)]
    enum WindowTarget {
        /// A project window row: focus it.
        Window { owner: String },
        /// A favorite-file row: focus the frontmost window at click time and open the file there.
        File { path: String },
    }

    #[derive(Clone, Serialize)]
    #[serde(rename_all = "camelCase")]
    struct MenuBarOpenChat {
        chat_id: String,
        root: String,
        title: String,
    }

    #[derive(Clone, Debug, PartialEq, Eq)]
    struct StatusVisual {
        state: MenuBarVisualState,
        tooltip: String,
    }

    struct StatusIcons {
        idle: Option<Retained<NSImage>>,
        loading: Option<Vec<Retained<NSImage>>>,
        success: Option<Retained<NSImage>>,
        failure: Option<Retained<NSImage>>,
    }

    #[derive(Clone, Copy, Debug, PartialEq)]
    struct TaskRowLayout {
        summary_width: f64,
        project_width: f64,
        project_right: f64,
        outcome_right: f64,
    }

    impl TaskRowLayout {
        fn from_widths(summary_width: f64, project_width: f64, outcome_width: f64) -> Self {
            let project_right = summary_width + TASK_COLUMN_GAP + project_width;
            let outcome_right = project_right + TASK_COLUMN_GAP + outcome_width;
            Self {
                summary_width,
                project_width,
                project_right,
                outcome_right,
            }
        }
    }

    thread_local! {
        static STATUS_ITEM: RefCell<Option<Retained<NSStatusItem>>> = RefCell::new(None);
        static STATUS_MENU: RefCell<Option<Retained<NSMenu>>> = RefCell::new(None);
        static STATUS_TARGET: RefCell<Option<Retained<StatusTarget>>> = RefCell::new(None);
        static STATUS_DELEGATE: RefCell<Option<Retained<StatusMenuDelegate>>> = RefCell::new(None);
        static STATUS_ICONS: RefCell<StatusIcons> = RefCell::new(StatusIcons {
            idle: None,
            loading: None,
            success: None,
            failure: None,
        });
        static STATUS_LOADING_TIMER: RefCell<Option<Retained<NSTimer>>> = RefCell::new(None);
        static STATUS_LOADING_FRAME: Cell<usize> = const { Cell::new(0) };
        static STATUS_LOADING_STARTED: Cell<Option<Instant>> = const { Cell::new(None) };
        static STATUS_VISUAL: RefCell<Option<StatusVisual>> = RefCell::new(None);
        static TASK_TARGETS: RefCell<Vec<TaskTarget>> = RefCell::new(Vec::new());
        static WINDOW_TARGETS: RefCell<Vec<WindowTarget>> = RefCell::new(Vec::new());
        static MENU_OPEN: Cell<bool> = const { Cell::new(false) };
        static MENU_KEYS: RefCell<Vec<(String, String)>> = RefCell::new(Vec::new());
        static MENU_HIDDEN: Cell<usize> = const { Cell::new(0) };
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "TideStatusTarget"]
        #[ivars = ()]
        struct StatusTarget;

        impl StatusTarget {
            #[unsafe(method(statusTick:))]
            fn status_tick(&self, _timer: &NSTimer) {
                advance_loading_motion();
            }

            #[unsafe(method(statusOpenTask:))]
            fn open_task(&self, sender: &NSMenuItem) {
                let index = sender.tag();
                if index < 0 { return; }
                let target = TASK_TARGETS.with(|list| list.borrow().get(index as usize).cloned());
                let Some(target) = target else { return };
                let Some(app) = APP.get().cloned() else { return };
                let Some(window) = app.get_webview_window(&target.owner) else { return };
                let _ = app.show();
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
                let _ = app.emit_to(target.owner.as_str(), "app:shown", ());
                let _ = app.emit_to(
                    target.owner.as_str(),
                    "menu-bar:open-chat",
                    MenuBarOpenChat {
                        chat_id: target.chat_id,
                        root: target.root,
                        title: target.title,
                    },
                );
            }

            #[unsafe(method(statusOpenWindow:))]
            fn open_window(&self, sender: &NSMenuItem) {
                let index = sender.tag();
                if index < 0 { return; }
                let target = WINDOW_TARGETS.with(|list| list.borrow().get(index as usize).cloned());
                let Some(target) = target else { return };
                let Some(app) = APP.get().cloned() else { return };
                let owner = match &target {
                    WindowTarget::Window { owner } => owner.clone(),
                    WindowTarget::File { .. } => {
                        let Some(label) = frontmost_window_label(&app) else { return };
                        label
                    }
                };
                let Some(window) = app.get_webview_window(&owner) else { return };
                let _ = app.show();
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
                let _ = app.emit_to(owner.as_str(), "app:shown", ());
                if let WindowTarget::File { path } = target {
                    let state = app.state::<AppState>();
                    state.queue_file_open(&owner, path);
                    let _ = app.emit_to(owner.as_str(), "app:open-file", ());
                }
            }
        }
    );

    define_class!(
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "TideStatusMenuDelegate"]
        #[ivars = ()]
        struct StatusMenuDelegate;

        impl StatusMenuDelegate {
            #[unsafe(method(menuNeedsUpdate:))]
            fn menu_needs_update(&self, menu: &NSMenu) {
                refresh_menu(menu);
            }

            #[unsafe(method(menuWillOpen:))]
            fn menu_will_open(&self, _menu: &NSMenu) {
                MENU_OPEN.set(true);
                pause_status_animation();
            }

            #[unsafe(method(menuDidClose:))]
            fn menu_did_close(&self, _menu: &NSMenu) {
                MENU_OPEN.set(false);
                resume_status_animation();
            }
        }
    );

    unsafe impl objc2_foundation::NSObjectProtocol for StatusMenuDelegate {}
    unsafe impl NSMenuDelegate for StatusMenuDelegate {}

    impl StatusTarget {
        fn new(mtm: MainThreadMarker) -> Retained<Self> {
            let this = mtm.alloc().set_ivars(());
            unsafe { msg_send![super(this), init] }
        }
    }

    impl StatusMenuDelegate {
        fn new(mtm: MainThreadMarker) -> Retained<Self> {
            let this = mtm.alloc().set_ivars(());
            unsafe { msg_send![super(this), init] }
        }
    }

    static APP: OnceLock<AppHandle> = OnceLock::new();

    pub fn install(app: &AppHandle) {
        let _ = APP.set(app.clone());
    }

    fn current_strings() -> &'static Strings {
        let locale = APP
            .get()
            .map(|app| {
                let tag = crate::commands::theme::read_settings(app).locale;
                crate::i18n::Locale::from_tag(&tag)
            })
            .unwrap_or(crate::i18n::Locale::En);
        crate::i18n::strings(locale)
    }

    fn loading_status_icon(frame: usize) -> Option<Retained<NSImage>> {
        let index = frame % LOADING_FRAME_COUNT;
        STATUS_ICONS.with(|slot| {
            let mut icons = slot.borrow_mut();
            if icons.loading.is_none() {
                let mut frames = Vec::with_capacity(LOADING_FRAME_COUNT);
                for bytes in LOADING_FRAME_BYTES {
                    frames.push(template_image(bytes, STATUS_ICON_SIZE, STATUS_ICON_SIZE)?);
                }
                icons.loading = Some(frames);
            }
            icons.loading.as_ref()?.get(index).cloned()
        })
    }

    fn status_icon(state: MenuBarVisualState) -> Option<Retained<NSImage>> {
        if state == MenuBarVisualState::Loading {
            return loading_status_icon(0);
        }
        STATUS_ICONS.with(|slot| {
            let mut icons = slot.borrow_mut();
            let cached = match state {
                MenuBarVisualState::Idle => icons.idle.clone(),
                MenuBarVisualState::Loading => None,
                MenuBarVisualState::Success => icons.success.clone(),
                MenuBarVisualState::Failure => icons.failure.clone(),
                MenuBarVisualState::Hidden => None,
            };
            if cached.is_some() {
                return cached;
            }
            let bytes: &'static [u8] = match state {
                MenuBarVisualState::Idle => {
                    include_bytes!("../../assets/status-bar/tide-template.png")
                }
                MenuBarVisualState::Loading => return None,
                MenuBarVisualState::Success => {
                    include_bytes!("../../assets/status-bar/tide-success-template.png")
                }
                MenuBarVisualState::Failure => {
                    include_bytes!("../../assets/status-bar/tide-alert-template.png")
                }
                MenuBarVisualState::Hidden => return None,
            };
            let icon = template_image(bytes, STATUS_ICON_SIZE, STATUS_ICON_SIZE)?;
            match state {
                MenuBarVisualState::Idle => icons.idle = Some(icon.clone()),
                MenuBarVisualState::Loading => {}
                MenuBarVisualState::Success => icons.success = Some(icon.clone()),
                MenuBarVisualState::Failure => icons.failure = Some(icon.clone()),
                MenuBarVisualState::Hidden => {}
            }
            Some(icon)
        })
    }

    fn template_image(bytes: &[u8], width: f64, height: f64) -> Option<Retained<NSImage>> {
        let data = unsafe { NSData::dataWithBytes_length(bytes.as_ptr().cast(), bytes.len()) };
        let image = NSImage::initWithData(NSImage::alloc(), &data)?;
        image.setSize(NSSize::new(width, height));
        image.setTemplate(true);
        Some(image)
    }

    fn font_attributes(font: &NSFont) -> Retained<NSDictionary<NSAttributedStringKey, AnyObject>> {
        NSDictionary::from_slices(
            &[unsafe { NSFontAttributeName }],
            &[font.as_ref() as &AnyObject],
        )
    }

    fn text_width(text: &str, attributes: &NSDictionary<NSAttributedStringKey, AnyObject>) -> f64 {
        let value = NSString::from_str(text);
        unsafe { value.sizeWithAttributes(Some(attributes)).width }
    }

    fn ellipsize_to_width(
        text: &str,
        max_width: f64,
        attributes: &NSDictionary<NSAttributedStringKey, AnyObject>,
    ) -> String {
        if text_width(text, attributes) <= max_width {
            return text.to_string();
        }
        let ellipsis = "…";
        if text_width(ellipsis, attributes) > max_width {
            return String::new();
        }
        let source = NSString::from_str(text);
        let mut kept = 0usize;
        let mut index = 0usize;
        while index < source.length() {
            let range = source.rangeOfComposedCharacterSequenceAtIndex(index);
            let end = range.location + range.length;
            let prefix = source.substringWithRange(NSRange::new(0, end));
            let candidate = format!("{}…", prefix);
            if text_width(&candidate, attributes) > max_width {
                break;
            }
            kept = end;
            index = end;
        }
        let prefix = source.substringWithRange(NSRange::new(0, kept));
        format!("{}…", prefix)
    }

    fn status_tooltip(snapshot: &MenuBarSnapshot, tr: &Strings) -> &'static str {
        match snapshot.visual_state() {
            MenuBarVisualState::Loading => tr.task_active,
            MenuBarVisualState::Success => tr.task_success,
            MenuBarVisualState::Failure => tr.task_failure,
            MenuBarVisualState::Idle if snapshot.total > 0 => tr.agent_tasks,
            MenuBarVisualState::Idle | MenuBarVisualState::Hidden => tr.no_agent_tasks,
        }
    }

    fn reduce_motion_enabled() -> bool {
        NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceMotion()
    }

    fn status_button(mtm: MainThreadMarker) -> Option<Retained<NSStatusBarButton>> {
        let item = STATUS_ITEM.with(|slot| slot.borrow().clone())?;
        item.button(mtm)
    }

    fn loading_frame_index(elapsed: Duration) -> usize {
        let step = elapsed.as_millis() / u128::from(LOADING_FRAME_INTERVAL_MS);
        (step as usize) % LOADING_FRAME_COUNT
    }

    fn set_loading_frame(button: &NSStatusBarButton, frame: usize) {
        let frame = frame % LOADING_FRAME_COUNT;
        STATUS_LOADING_FRAME.set(frame);
        if let Some(icon) = loading_status_icon(frame) {
            button.setImage(Some(&icon));
            button.setNeedsDisplay();
        }
    }

    fn stop_status_motion(button: &NSStatusBarButton) {
        let timer = STATUS_LOADING_TIMER.with(|slot| slot.borrow_mut().take());
        if let Some(timer) = timer {
            timer.invalidate();
        }
        STATUS_LOADING_STARTED.set(None);
        STATUS_LOADING_FRAME.set(0);
        if let Some(layer) = button.layer() {
            layer.removeAllAnimations();
            layer.setOpacity(1.0);
        }
    }

    fn status_loading_active() -> bool {
        STATUS_VISUAL.with(|slot| {
            slot.borrow()
                .as_ref()
                .map_or(false, |visual| visual.state == MenuBarVisualState::Loading)
        })
    }

    fn basic_status_animation(
        key_path: &str,
        from: f64,
        to: f64,
        duration: f64,
        autoreverses: bool,
    ) -> Retained<CABasicAnimation> {
        let key_path = NSString::from_str(key_path);
        let animation = CABasicAnimation::animationWithKeyPath(Some(&key_path));
        let from = NSNumber::numberWithDouble(from);
        let to = NSNumber::numberWithDouble(to);
        unsafe {
            animation.setFromValue(Some(from.as_ref() as &AnyObject));
            animation.setToValue(Some(to.as_ref() as &AnyObject));
        }
        animation.setDuration(duration);
        animation.setAutoreverses(autoreverses);
        animation.setRepeatCount(if autoreverses { f32::INFINITY } else { 1.0 });
        let timing = CAMediaTimingFunction::functionWithName(unsafe {
            kCAMediaTimingFunctionEaseInEaseOut
        });
        animation.setTimingFunction(Some(&timing));
        animation
    }

    fn advance_loading_motion() {
        if MENU_OPEN.get() {
            return;
        }
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let Some(button) = status_button(mtm) else {
            return;
        };
        if !status_loading_active() {
            stop_status_motion(&button);
            return;
        }
        let Some(started) = STATUS_LOADING_STARTED.get() else {
            return;
        };
        let frame = loading_frame_index(started.elapsed());
        if frame != STATUS_LOADING_FRAME.get() {
            set_loading_frame(&button, frame);
        }
    }

    fn start_loading_motion(button: &NSStatusBarButton) {
        stop_status_motion(button);
        set_loading_frame(button, 0);
        if MENU_OPEN.get() || reduce_motion_enabled() {
            return;
        }
        let Some(target) = STATUS_TARGET.with(|slot| slot.borrow().clone()) else {
            return;
        };
        let target_ref: &AnyObject =
            unsafe { &*(Retained::as_ptr(&target) as *const AnyObject) };
        let timer = unsafe {
            NSTimer::timerWithTimeInterval_target_selector_userInfo_repeats(
                LOADING_FRAME_INTERVAL_SECS,
                target_ref,
                sel!(statusTick:),
                None,
                true,
            )
        };
        STATUS_LOADING_STARTED.set(Some(Instant::now()));
        unsafe {
            NSRunLoop::mainRunLoop().addTimer_forMode(&timer, NSRunLoopCommonModes);
        }
        STATUS_LOADING_TIMER.with(|slot| *slot.borrow_mut() = Some(timer));
    }

    fn play_status_reveal(button: &NSStatusBarButton) {
        if MENU_OPEN.get() || reduce_motion_enabled() {
            return;
        }
        let Some(layer) = button.layer() else {
            return;
        };
        layer.removeAllAnimations();
        layer.setOpacity(1.0);
        let reveal = basic_status_animation(
            "opacity",
            0.35,
            1.0,
            STATE_REVEAL_DURATION,
            false,
        );
        layer.addAnimation_forKey(&reveal, Some(&NSString::from_str("tide.state.reveal")));
    }

    fn apply_status_visual(button: &NSStatusBarButton, state: MenuBarVisualState) {
        if state == MenuBarVisualState::Loading {
            start_loading_motion(button);
        } else {
            stop_status_motion(button);
            if let Some(icon) = status_icon(state) {
                button.setImage(Some(&icon));
            }
        }
        button.setTitle(&NSString::from_str(""));
        match state {
            MenuBarVisualState::Success | MenuBarVisualState::Failure => {
                play_status_reveal(button)
            }
            MenuBarVisualState::Hidden | MenuBarVisualState::Idle | MenuBarVisualState::Loading => {}
        }
    }

    fn pause_status_animation() {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        if let Some(button) = status_button(mtm) {
            stop_status_motion(&button);
            if status_loading_active() {
                set_loading_frame(&button, 0);
            }
        }
    }

    fn resume_status_animation() {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        if status_loading_active() {
            if let Some(button) = status_button(mtm) {
                start_loading_motion(&button);
            }
        }
    }

    pub fn sync_status_item(snapshot: &MenuBarSnapshot) {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let tr = current_strings();
        if MENU_OPEN.get() {
            update_open_menu(snapshot, tr);
        }
        if !snapshot.is_visible() {
            let item = STATUS_ITEM.with(|slot| slot.borrow().clone());
            if let Some(item) = item {
                if let Some(button) = item.button(mtm) {
                    stop_status_motion(&button);
                }
                item.setVisible(false);
            }
            STATUS_VISUAL.with(|slot| *slot.borrow_mut() = None);
            return;
        }
        let item = ensure_item(mtm);
        let Some(button) = item.button(mtm) else {
            return;
        };
        let visual = StatusVisual {
            state: snapshot.visual_state(),
            tooltip: status_tooltip(snapshot, tr).to_string(),
        };
        let previous = STATUS_VISUAL.with(|slot| slot.borrow().clone());
        if previous.as_ref() == Some(&visual) {
            item.setVisible(true);
            return;
        }
        let state_changed = previous
            .as_ref()
            .map_or(true, |prior| prior.state != visual.state);
        if state_changed {
            apply_status_visual(&button, visual.state);
        }
        let label = NSString::from_str(&visual.tooltip);
        let _: () = unsafe { msg_send![&button, setAccessibilityLabel: &*label] };
        button.setToolTip(Some(&NSString::from_str(&visual.tooltip)));
        item.setVisible(true);
        STATUS_VISUAL.with(|slot| *slot.borrow_mut() = Some(visual));
    }

    fn ensure_item(mtm: MainThreadMarker) -> Retained<NSStatusItem> {
        STATUS_ITEM.with(|slot| {
            if let Some(item) = slot.borrow().as_ref() {
                return item.clone();
            }
            let bar = NSStatusBar::systemStatusBar();
            let item = bar.statusItemWithLength(bar.thickness());
            if let Some(button) = item.button(mtm) {
                if let Some(icon) = status_icon(MenuBarVisualState::Idle) {
                    button.setImage(Some(&icon));
                }
                button.setTitle(&NSString::from_str(""));
                button.setImagePosition(NSCellImagePosition::ImageOnly);
                button.setImageHugsTitle(false);
                button.setAlignment(NSTextAlignment::Center);
                button.setImageScaling(NSImageScaling::ScaleProportionallyDown);
                button.setWantsLayer(true);
            }
            let menu = NSMenu::new(mtm);
            menu.setAutoenablesItems(false);
            let target = StatusTarget::new(mtm);
            let delegate = StatusMenuDelegate::new(mtm);
            menu.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
            item.setMenu(Some(&menu));
            *slot.borrow_mut() = Some(item.clone());
            STATUS_MENU.with(|held| *held.borrow_mut() = Some(menu));
            STATUS_TARGET.with(|held| *held.borrow_mut() = Some(target));
            STATUS_DELEGATE.with(|held| *held.borrow_mut() = Some(delegate));
            item
        })
    }

    fn task_status(state: MenuBarTaskState, tr: &Strings) -> &'static str {
        match state {
            MenuBarTaskState::Queued => tr.queued,
            MenuBarTaskState::Running => tr.running,
            MenuBarTaskState::Settled(MenuBarTaskOutcome::Success) => tr.completed,
            MenuBarTaskState::Settled(MenuBarTaskOutcome::Failed) => tr.failed,
            MenuBarTaskState::Settled(MenuBarTaskOutcome::Stopped) => tr.stopped,
        }
    }

    struct TaskTitle {
        plain: String,
        attributed: Retained<NSAttributedString>,
        accessible: String,
    }

    fn task_status_color(tone: MenuBarTaskTone) -> Retained<NSColor> {
        match tone {
            MenuBarTaskTone::Queued => NSColor::secondaryLabelColor(),
            MenuBarTaskTone::Running => NSColor::systemOrangeColor(),
            MenuBarTaskTone::Completed => NSColor::systemGreenColor(),
            MenuBarTaskTone::Failed => NSColor::systemRedColor(),
            MenuBarTaskTone::Stopped => NSColor::secondaryLabelColor(),
        }
    }

    fn task_row_tabs(layout: TaskRowLayout) -> [(f64, NSTextAlignment); 2] {
        [
            (layout.project_right, NSTextAlignment::Right),
            (layout.outcome_right, NSTextAlignment::Right),
        ]
    }

    fn task_row_layout(tr: &Strings) -> TaskRowLayout {
        let menu_font = NSFont::menuFontOfSize(0.0);
        let attributes = font_attributes(&menu_font);
        let status_width = [tr.queued, tr.running, tr.completed, tr.failed, tr.stopped]
            .into_iter()
            .map(|status| text_width(status, &attributes))
            .fold(TASK_STATUS_MIN_WIDTH, f64::max)
            .min(TASK_STATUS_MAX_WIDTH);
        let longest_duration = format_agent_duration(3_661_000);
        let duration_width = text_width(&longest_duration, &attributes)
            .clamp(TASK_DURATION_MIN_WIDTH, TASK_DURATION_MAX_WIDTH);
        let separator_width = text_width(TASK_OUTCOME_SEPARATOR, &attributes);
        TaskRowLayout::from_widths(
            TASK_SUMMARY_WIDTH,
            TASK_PROJECT_WIDTH,
            status_width + separator_width + duration_width,
        )
    }

    fn task_title(
        task: &crate::menu_bar::MenuBarTaskSnapshot,
        tr: &Strings,
        layout: TaskRowLayout,
    ) -> TaskTitle {
        let menu_font = NSFont::menuFontOfSize(0.0);
        let attributes = font_attributes(&menu_font);
        let summary = ellipsize_to_width(&task.summary, layout.summary_width, &attributes);
        let project = ellipsize_to_width(&task.project_name, layout.project_width, &attributes);
        let status = task_status(task.state, tr);
        let duration = task
            .duration_ms
            .map(format_agent_duration)
            .unwrap_or_default();
        let outcome = if duration.is_empty() {
            status.to_string()
        } else {
            format!("{duration}{TASK_OUTCOME_SEPARATOR}{status}")
        };
        let plain = if duration.is_empty() {
            format!("{summary} — {project} — {status}")
        } else {
            format!("{summary} — {project} — {duration} — {status}")
        };
        let accessible = if duration.is_empty() {
            format!(
                "{} — {} — {} — {}",
                provider_name(&task.provider),
                task.summary,
                task.project_name,
                status
            )
        } else {
            format!(
                "{} — {} — {} — {} — {}",
                provider_name(&task.provider),
                task.summary,
                task.project_name,
                duration,
                status
            )
        };
        let options: Retained<NSDictionary<objc2_app_kit::NSTextTabOptionKey, AnyObject>> =
            NSDictionary::new();
        let tabs = task_row_tabs(layout).map(|(location, alignment)| unsafe {
            NSTextTab::initWithTextAlignment_location_options(
                NSTextTab::alloc(),
                alignment,
                location,
                &options,
            )
        });
        let tab_array = NSArray::from_retained_slice(&tabs);
        let paragraph = NSMutableParagraphStyle::new();
        paragraph.setTabStops(Some(&tab_array));
        let text = NSString::from_str(&format!("{summary}\t{project}\t{outcome}"));
        let text_attributes = NSDictionary::from_slices(
            &[unsafe { NSParagraphStyleAttributeName }, unsafe {
                NSFontAttributeName
            }],
            &[
                paragraph.as_ref() as &AnyObject,
                menu_font.as_ref() as &AnyObject,
            ],
        );
        let attributed = unsafe {
            NSMutableAttributedString::initWithString_attributes(
                NSMutableAttributedString::alloc(),
                &text,
                Some(&text_attributes),
            )
        };
        let outcome_location =
            summary.encode_utf16().count() + 1 + project.encode_utf16().count() + 1;
        let duration_length = duration.encode_utf16().count();
        let status_length = status.encode_utf16().count();
        let status_location = if duration.is_empty() {
            outcome_location
        } else {
            let duration_location = outcome_location;
            let duration_color = NSColor::secondaryLabelColor();
            unsafe {
                attributed.addAttribute_value_range(
                    NSForegroundColorAttributeName,
                    duration_color.as_ref() as &AnyObject,
                    NSRange::new(duration_location, duration_length),
                );
            }
            outcome_location
                + duration_length
                + TASK_OUTCOME_SEPARATOR.encode_utf16().count()
        };
        let status_color = task_status_color(task.state.tone());
        unsafe {
            attributed.addAttribute_value_range(
                NSForegroundColorAttributeName,
                status_color.as_ref() as &AnyObject,
                NSRange::new(status_location, status_length),
            );
        }
        let attributed: Retained<NSAttributedString> = attributed.into_super();
        TaskTitle {
            plain,
            attributed,
            accessible,
        }
    }

    fn apply_task_item(
        item: &NSMenuItem,
        task: &crate::menu_bar::MenuBarTaskSnapshot,
        tr: &Strings,
        layout: TaskRowLayout,
    ) {
        let title = task_title(task, tr, layout);
        item.setTitle(&NSString::from_str(&title.plain));
        item.setAttributedTitle(Some(&title.attributed));
        if let Some(image) = provider_image(&task.provider) {
            item.setImage(Some(&image));
        }
        let label = NSString::from_str(&title.accessible);
        let _: () = unsafe { msg_send![item, setAccessibilityLabel: &*label] };
    }

    fn update_open_menu(snapshot: &MenuBarSnapshot, tr: &Strings) {
        if !snapshot.is_visible() || snapshot.tasks.is_empty() {
            return;
        }
        let keys: Vec<(String, String)> = snapshot
            .tasks
            .iter()
            .map(|task| (task.key.owner.clone(), task.key.chat_id.clone()))
            .collect();
        let same_rows =
            MENU_KEYS.with(|saved| *saved.borrow() == keys) && MENU_HIDDEN.get() == snapshot.hidden;
        if !same_rows {
            return;
        }
        let Some(menu) = STATUS_MENU.with(|slot| slot.borrow().clone()) else {
            return;
        };
        let Some(app) = APP.get().cloned() else {
            return;
        };
        let layout = task_row_layout(tr);
        for (index, task) in snapshot.tasks.iter().enumerate() {
            let Some(item) = menu.itemAtIndex(index as isize + 1) else {
                continue;
            };
            apply_task_item(&item, task, tr, layout);
            item.setEnabled(app.get_webview_window(&task.key.owner).is_some());
            menu.itemChanged(&item);
        }
    }

    fn refresh_menu(menu: &NSMenu) {
        let Some(app) = APP.get().cloned() else {
            return;
        };
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let tr = current_strings();
        menu.removeAllItems();

        let target = STATUS_TARGET.with(|slot| slot.borrow().clone());
        let Some(target) = target else { return };
        let target_ref: &AnyObject = unsafe { &*(Retained::as_ptr(&target) as *const AnyObject) };
        let mut task_targets: Vec<TaskTarget> = Vec::new();
        let layout = task_row_layout(tr);
        let snapshot = crate::menu_bar::snapshot(&app);
        if snapshot.is_visible() && !snapshot.tasks.is_empty() {
            add_header(menu, mtm, tr.agent_tasks);
            for task in &snapshot.tasks {
                let tag = task_targets.len() as isize;
                let alive = app.get_webview_window(&task.key.owner).is_some();
                task_targets.push(TaskTarget {
                    owner: task.key.owner.clone(),
                    chat_id: task.key.chat_id.clone(),
                    root: task.root.clone(),
                    title: task.title.clone(),
                });
                let item = task_item(mtm, task, tag, target_ref, tr, layout);
                item.setEnabled(alive);
                menu.addItem(&item);
            }
            if snapshot.hidden > 0 {
                let more = plain_item(mtm, tr.more_tasks);
                more.setEnabled(false);
                menu.addItem(&more);
            }
        } else {
            let item = plain_item(mtm, tr.no_agent_tasks);
            item.setEnabled(false);
            menu.addItem(&item);
        }
        let keys = snapshot
            .tasks
            .iter()
            .map(|task| (task.key.owner.clone(), task.key.chat_id.clone()))
            .collect();
        MENU_KEYS.with(|slot| *slot.borrow_mut() = keys);
        MENU_HIDDEN.set(snapshot.hidden);
        TASK_TARGETS.with(|list| *list.borrow_mut() = task_targets);

        // --- Open windows and favorite files sections (macOS only, settings-gated) ---
        let settings = crate::commands::theme::read_settings(&app);
        let session = crate::commands::theme::read_session(&app);
        let mut window_targets: Vec<WindowTarget> = Vec::new();

        if settings.agent_menu_bar_windows {
            let state = app.state::<AppState>();
            let entries = state.window_entries();
            if !entries.is_empty() {
                menu.addItem(&NSMenuItem::separatorItem(mtm));
                add_header(menu, mtm, tr.open_windows);
                for (owner, path) in &entries {
                    let path_str = path.to_string_lossy();
                    let saved_name = session
                        .recent
                        .iter()
                        .find(|rw| rw.path == path_str.as_ref())
                        .map(|rw| rw.name.as_str())
                        .unwrap_or("");
                    let display =
                        crate::dock_menu::display_name(saved_name, &path_str);
                    let tag = window_targets.len() as isize;
                    window_targets.push(WindowTarget::Window { owner: owner.clone() });
                    let item = window_menu_item(mtm, &display, tag, target_ref);
                    let alive = app.get_webview_window(owner).is_some();
                    item.setEnabled(alive);
                    menu.addItem(&item);
                }
            }
        }

        if settings.agent_menu_bar_recent_files {
            let files = select_recent_favorites(
                &session.favorite_files,
                MAX_MENU_FAVORITE_FILES,
                |path| std::fs::metadata(path).and_then(|meta| meta.modified()).ok(),
            );
            if !files.is_empty() {
                let has_window = !current_window_candidates(&app).is_empty();
                menu.addItem(&NSMenuItem::separatorItem(mtm));
                add_header(menu, mtm, tr.recent_files);
                for file in &files {
                    let parent = std::path::Path::new(&file.path)
                        .parent()
                        .filter(|p| !p.as_os_str().is_empty())
                        .map(|p| p.to_string_lossy().to_string());
                    let display = match parent {
                        Some(p) => format!("{}  —  {}", file.name, p),
                        None => file.name.clone(),
                    };
                    let tag = window_targets.len() as isize;
                    window_targets.push(WindowTarget::File { path: file.path.clone() });
                    let item = window_menu_item(mtm, &display, tag, target_ref);
                    item.setEnabled(has_window);
                    menu.addItem(&item);
                }
            }
        }

        WINDOW_TARGETS.with(|list| *list.borrow_mut() = window_targets);
    }

    fn task_item(
        mtm: MainThreadMarker,
        task: &crate::menu_bar::MenuBarTaskSnapshot,
        tag: isize,
        target: &AnyObject,
        tr: &Strings,
        layout: TaskRowLayout,
    ) -> Retained<NSMenuItem> {
        let item = unsafe {
            NSMenuItem::initWithTitle_action_keyEquivalent(
                mtm.alloc(),
                &NSString::from_str(""),
                Some(sel!(statusOpenTask:)),
                &NSString::from_str(""),
            )
        };
        apply_task_item(&item, task, tr, layout);
        item.setTag(tag);
        unsafe { item.setTarget(Some(target)) };
        item
    }

    fn provider_name(provider: &str) -> &str {
        match provider {
            "claude" => "Claude",
            "codex" => "Codex",
            "copilot" => "GitHub Copilot",
            "cursor" => "Cursor",
            "gemini" => "Gemini",
            "goose" => "Goose",
            "opencode" => "OpenCode",
            "qwen" => "Qwen",
            other => other,
        }
    }

    fn provider_image(provider: &str) -> Option<Retained<NSImage>> {
        let (bytes, monochrome): (&'static [u8], bool) = match provider {
            "claude" => (
                include_bytes!("../../src/assets/agentIcons/claude.svg"),
                false,
            ),
            "codex" => (
                include_bytes!("../../src/assets/agentIcons/codex.svg"),
                true,
            ),
            "copilot" => (
                include_bytes!("../../src/assets/agentIcons/copilot.svg"),
                true,
            ),
            "cursor" => (
                include_bytes!("../../src/assets/agentIcons/cursor.svg"),
                true,
            ),
            "gemini" => (
                include_bytes!("../../src/assets/agentIcons/gemini.svg"),
                false,
            ),
            "goose" => (
                include_bytes!("../../src/assets/agentIcons/goose.svg"),
                true,
            ),
            "opencode" => (
                include_bytes!("../../src/assets/agentIcons/opencode.svg"),
                true,
            ),
            "qwen" => (
                include_bytes!("../../src/assets/agentIcons/qwen.svg"),
                false,
            ),
            _ => (include_bytes!("../../assets/icons/ui/agent.svg"), true),
        };
        let data = unsafe { NSData::dataWithBytes_length(bytes.as_ptr().cast(), bytes.len()) };
        let image = NSImage::initWithData(NSImage::alloc(), &data)?;
        if monochrome {
            image.setTemplate(true);
        }
        Some(image)
    }

    fn add_header(menu: &NSMenu, mtm: MainThreadMarker, title: &str) {
        let item = plain_item(mtm, title);
        item.setEnabled(false);
        menu.addItem(&item);
    }

    fn plain_item(mtm: MainThreadMarker, title: &str) -> Retained<NSMenuItem> {
        unsafe {
            NSMenuItem::initWithTitle_action_keyEquivalent(
                mtm.alloc(),
                &NSString::from_str(title),
                None,
                &NSString::from_str(""),
            )
        }
    }

    /// One clickable open-window / recent-file row: plain title plus the shared focus action.
    fn window_menu_item(
        mtm: MainThreadMarker,
        title: &str,
        tag: isize,
        target: &AnyObject,
    ) -> Retained<NSMenuItem> {
        let item = unsafe {
            NSMenuItem::initWithTitle_action_keyEquivalent(
                mtm.alloc(),
                &NSString::from_str(title),
                Some(sel!(statusOpenWindow:)),
                &NSString::from_str(""),
            )
        };
        item.setTag(tag);
        unsafe { item.setTarget(Some(target)) };
        item
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use crate::menu_bar::MenuBarPhase;

        fn snapshot(
            running: usize,
            completed: usize,
            remaining: usize,
            failed: usize,
            stopped: usize,
        ) -> MenuBarSnapshot {
            MenuBarSnapshot {
                enabled: true,
                total: running + completed + remaining + failed + stopped,
                running,
                completed,
                remaining,
                failed,
                stopped,
                phase: Some(MenuBarPhase::Running),
                tasks: Vec::new(),
                hidden: 0,
            }
        }

        #[test]
        fn status_tooltip_uses_state_copy_without_counts() {
            let tr = crate::i18n::strings(crate::i18n::Locale::En);
            assert_eq!(status_tooltip(&snapshot(2, 5, 3, 0, 0), tr), tr.task_active);

            let mut success = snapshot(0, 7, 0, 0, 0);
            success.phase = Some(MenuBarPhase::Success);
            assert_eq!(status_tooltip(&success, tr), tr.task_success);

            let mut failure = snapshot(0, 5, 0, 2, 0);
            failure.phase = Some(MenuBarPhase::Failure);
            assert_eq!(status_tooltip(&failure, tr), tr.task_failure);

            let mut idle = snapshot(0, 5, 0, 0, 0);
            idle.phase = None;
            assert_eq!(status_tooltip(&idle, tr), tr.agent_tasks);
            assert_eq!(status_tooltip(&snapshot(0, 0, 0, 0, 0), tr), tr.no_agent_tasks);

            let copy = [
                tr.task_active,
                tr.task_success,
                tr.task_failure,
                tr.agent_tasks,
                tr.no_agent_tasks,
            ];
            assert!(copy
                .iter()
                .all(|text| !text.chars().any(|ch| ch.is_ascii_digit())));
        }

        #[test]
        fn loading_frame_cycle_advances_and_wraps() {
            let interval = LOADING_FRAME_INTERVAL_MS;
            assert_eq!(loading_frame_index(Duration::ZERO), 0);
            assert_eq!(loading_frame_index(Duration::from_millis(interval - 1)), 0);
            assert_eq!(loading_frame_index(Duration::from_millis(interval)), 1);
            let cycle = interval * LOADING_FRAME_COUNT as u64;
            assert_eq!(loading_frame_index(Duration::from_millis(cycle)), 0);
            assert_eq!(
                loading_frame_index(Duration::from_millis(cycle + interval)),
                1
            );
            assert_eq!(LOADING_FRAME_BYTES.len(), LOADING_FRAME_COUNT);
        }

    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn display(id: &str, project: &str, revision: u64) -> MenuBarTaskDisplay {
        MenuBarTaskDisplay {
            id: id.into(),
            summary: format!("Task {id}\nwith details"),
            project_name: project.into(),
            title: "Review login".into(),
            revision,
        }
    }

    fn queued_task(
        owner: &str,
        chat: &str,
        task: &str,
        project: &str,
        revision: u64,
    ) -> MenuBarTaskInput {
        MenuBarTaskInput::from_queued(
            owner,
            chat,
            &format!("/work/{project}"),
            "codex",
            &display(task, project, revision),
        )
        .expect("valid queued task")
    }

    fn running_task(
        owner: &str,
        chat: &str,
        task: &str,
        run: &str,
        project: &str,
        revision: u64,
    ) -> MenuBarTaskInput {
        let mut input = MenuBarTaskInput::from_request(
            owner,
            chat,
            run,
            &format!("/work/{project}"),
            "codex",
            Some("Review login"),
            Some(&display(task, project, revision)),
        );
        input.key.task_id = task.into();
        input.key.run_id = run.into();
        input
    }

    fn queued(id: &str, owner: &str, project: &str) -> MenuBarTaskInput {
        queued_task(owner, id, id, project, 0)
    }

    fn running(id: &str, owner: &str, project: &str) -> MenuBarTaskInput {
        running_task(owner, id, id, &format!("run-{id}"), project, 0)
    }

    fn key(id: &str, owner: &str) -> MenuBarTaskKey {
        MenuBarTaskKey {
            owner: owner.into(),
            chat_id: id.into(),
            task_id: id.into(),
            run_id: format!("run-{id}"),
        }
    }

    fn task_key(owner: &str, chat: &str, task: &str, run: &str) -> MenuBarTaskKey {
        MenuBarTaskKey {
            owner: owner.into(),
            chat_id: chat.into(),
            task_id: task.into(),
            run_id: run.into(),
        }
    }

    #[test]
    fn queued_task_promotes_to_running_and_success_without_adding_a_second_total() {
        let mut model = MenuBarModel::default();
        model.set_enabled(true, 0);
        assert!(model.queue(queued("a", "main", "ds-web"), 0));
        let snap = model.snapshot();
        assert_eq!(
            (snap.running, snap.completed, snap.remaining, snap.total),
            (0, 0, 1, 1)
        );

        assert!(model.start(running("a", "main", "ds-web"), 100));
        let snap = model.snapshot();
        assert_eq!(
            (snap.running, snap.completed, snap.remaining, snap.total),
            (1, 0, 0, 1)
        );

        assert!(model.finish(
            &key("a", "main"),
            MenuBarTaskOutcome::Success,
            Some(65_000),
            100
        ));
        let snap = model.snapshot();
        assert_eq!(
            (snap.running, snap.completed, snap.remaining, snap.total),
            (0, 1, 0, 1)
        );
        assert_eq!(snap.tasks[0].duration_ms, Some(65_000));
        assert_eq!(snap.phase, Some(MenuBarPhase::Running));
        model.advance(100 + SETTLE_DELAY_MS);
        assert_eq!(model.snapshot().phase, Some(MenuBarPhase::Success));
        model.advance(100 + SETTLE_DELAY_MS + OUTCOME_HOLD_MS);
        let snap = model.snapshot();
        assert_eq!(snap.phase, None);
        assert_eq!(snap.visual_state(), MenuBarVisualState::Idle);
        assert_eq!((snap.total, snap.completed, snap.tasks.len()), (1, 1, 1));
        assert_eq!(
            snap.tasks[0].state,
            MenuBarTaskState::Settled(MenuBarTaskOutcome::Success)
        );
        assert_eq!(snap.tasks[0].key.owner, "main");
        assert_eq!(snap.tasks[0].key.chat_id, "a");
        assert_eq!(snap.tasks[0].duration_ms, Some(65_000));
    }

    #[test]
    fn one_chat_tab_updates_one_row_across_queue_and_completed_turns() {
        let mut model = MenuBarModel::default();
        model.set_enabled(true, 0);
        assert!(model.queue(queued_task("main", "chat", "q1", "ds-web", 1), 0));
        assert!(model.queue(queued_task("main", "chat", "q2", "ds-web", 2), 1));
        let snap = model.snapshot();
        assert_eq!((snap.remaining, snap.total, snap.tasks.len()), (1, 1, 1));
        assert_eq!(snap.tasks[0].key.task_id, "q1");

        assert!(model.start(
            running_task("main", "chat", "q1", "run-1", "ds-web", 3),
            2
        ));
        let snap = model.snapshot();
        assert_eq!(
            (snap.running, snap.remaining, snap.total, snap.tasks.len()),
            (1, 0, 1, 1)
        );
        assert_eq!(snap.tasks[0].key.task_id, "q1");

        assert!(model.finish(
            &task_key("main", "chat", "q1", "run-1"),
            MenuBarTaskOutcome::Success,
            Some(1_000),
            1_002
        ));
        let snap = model.snapshot();
        assert_eq!(
            (snap.running, snap.completed, snap.remaining, snap.total, snap.tasks.len()),
            (0, 0, 1, 1, 1)
        );
        assert_eq!(snap.tasks[0].key.task_id, "q2");
        assert_eq!(snap.tasks[0].state, MenuBarTaskState::Queued);

        assert!(model.start(
            running_task("main", "chat", "q2", "run-2", "ds-web", 4),
            1_003
        ));
        assert!(model.finish(
            &task_key("main", "chat", "q2", "run-2"),
            MenuBarTaskOutcome::Failed,
            Some(2_000),
            3_003
        ));
        model.advance(3_003 + SETTLE_DELAY_MS);
        let snap = model.snapshot();
        assert_eq!(snap.phase, Some(MenuBarPhase::Failure));
        assert_eq!(
            (snap.failed, snap.completed, snap.total, snap.tasks.len()),
            (1, 0, 1, 1)
        );
        assert_eq!(snap.tasks[0].key.task_id, "q2");
        assert_eq!(snap.tasks[0].duration_ms, Some(2_000));
        model.advance(3_003 + SETTLE_DELAY_MS + OUTCOME_HOLD_MS);
        let snap = model.snapshot();
        assert_eq!(snap.phase, None);
        assert_eq!(snap.tasks.len(), 1);
        assert_eq!(
            snap.tasks[0].state,
            MenuBarTaskState::Settled(MenuBarTaskOutcome::Failed)
        );
    }

    #[test]
    fn menu_bar_visual_state_tracks_idle_loading_success_failure_and_disabled() {
        let mut model = MenuBarModel::default();
        model.set_enabled(true, 0);
        assert_eq!(model.snapshot().visual_state(), MenuBarVisualState::Idle);
        assert!(model.snapshot().is_visible());

        model.queue(queued("a", "main", "ds-web"), 0);
        assert_eq!(model.snapshot().visual_state(), MenuBarVisualState::Loading);
        model.start(running("a", "main", "ds-web"), 100);
        assert_eq!(model.snapshot().visual_state(), MenuBarVisualState::Loading);
        model.finish(&key("a", "main"), MenuBarTaskOutcome::Success, Some(60), 100);
        assert_eq!(model.snapshot().visual_state(), MenuBarVisualState::Loading);
        model.advance(100 + SETTLE_DELAY_MS);
        assert_eq!(model.snapshot().visual_state(), MenuBarVisualState::Success);
        model.advance(100 + SETTLE_DELAY_MS + OUTCOME_HOLD_MS);
        assert_eq!(model.snapshot().visual_state(), MenuBarVisualState::Idle);
        assert!(model.snapshot().is_visible());

        let failed_at = 3_000;
        model.start(running("b", "main", "tide"), failed_at);
        model.finish(&key("b", "main"), MenuBarTaskOutcome::Failed, Some(60), failed_at);
        model.advance(failed_at + SETTLE_DELAY_MS);
        assert_eq!(model.snapshot().visual_state(), MenuBarVisualState::Failure);

        model.set_enabled(false, failed_at + SETTLE_DELAY_MS);
        assert_eq!(model.snapshot().visual_state(), MenuBarVisualState::Hidden);
        assert!(!model.snapshot().is_visible());
    }

    #[test]
    fn counts_are_disjoint_and_remaining_queue_keeps_the_batch_live() {
        let mut model = MenuBarModel::default();
        model.set_enabled(true, 0);
        model.queue(queued("a", "main", "ds-web"), 0);
        model.queue(queued("b", "second", "tide"), 1);
        model.start(running("a", "main", "ds-web"), 2);
        model.finish(
            &key("a", "main"),
            MenuBarTaskOutcome::Failed,
            Some(1_000),
            10,
        );
        let snap = model.snapshot();
        assert_eq!(
            (
                snap.running,
                snap.completed,
                snap.remaining,
                snap.failed,
                snap.stopped,
                snap.total
            ),
            (0, 0, 1, 1, 0, 2)
        );
        model.advance(10_000);
        assert_eq!(model.snapshot().phase, Some(MenuBarPhase::Running));

        assert!(model.unqueue("second", "b", "b", 10_100));
        assert_eq!(model.snapshot().total, 1);
        model.advance(10_100 + SETTLE_DELAY_MS);
        assert_eq!(model.snapshot().phase, Some(MenuBarPhase::Failure));
    }

    #[test]
    fn late_queue_or_unqueue_requests_cannot_demote_or_remove_running_work() {
        let mut model = MenuBarModel::default();
        model.set_enabled(true, 0);
        model.queue(queued("a", "main", "ds-web"), 0);
        model.start(running("a", "main", "ds-web"), 1);
        assert!(!model.queue(queued("a", "main", "ds-web"), 2));
        assert!(!model.unqueue("main", "a", "a", 3));
        let snap = model.snapshot();
        assert_eq!(snap.tasks[0].state, MenuBarTaskState::Running);
        assert_eq!((snap.running, snap.remaining, snap.total), (1, 0, 1));
    }

    #[test]
    fn unqueue_removes_only_one_pending_item_and_keeps_the_row_alive() {
        let mut model = MenuBarModel::default();
        model.set_enabled(true, 0);
        model.queue(queued_task("main", "chat", "q1", "ds-web", 1), 0);
        model.queue(queued_task("main", "chat", "q2", "ds-web", 2), 1);
        model.queue(queued_task("main", "chat", "q3", "ds-web", 3), 2);
        model.start(
            running_task("main", "chat", "q1", "run-1", "ds-web", 4),
            3,
        );
        assert!(model.unqueue("main", "chat", "q2", 4));
        let snap = model.snapshot();
        assert_eq!(
            (snap.running, snap.remaining, snap.total, snap.tasks.len()),
            (1, 0, 1, 1)
        );
        assert_eq!(snap.tasks[0].key.task_id, "q1");

        model.finish(
            &task_key("main", "chat", "q1", "run-1"),
            MenuBarTaskOutcome::Success,
            Some(10),
            14,
        );
        let snap = model.snapshot();
        assert_eq!(snap.tasks[0].key.task_id, "q3");
        assert_eq!(snap.tasks[0].state, MenuBarTaskState::Queued);
        assert_eq!((snap.total, snap.tasks.len()), (1, 1));
    }

    #[test]
    fn duplicate_or_mismatched_finish_is_ignored_and_fallback_duration_is_recorded() {
        let mut model = MenuBarModel::default();
        model.set_enabled(true, 0);
        model.start(running("a", "main", "ds-web"), 100);
        let mut wrong = key("a", "main");
        wrong.run_id = "other-run".into();
        assert!(!model.finish(&wrong, MenuBarTaskOutcome::Failed, Some(5), 200));
        assert!(model.finish(&key("a", "main"), MenuBarTaskOutcome::Success, None, 250));
        assert!(!model.finish(&key("a", "main"), MenuBarTaskOutcome::Failed, Some(5), 260));
        let snap = model.snapshot();
        assert_eq!(
            snap.tasks[0].state,
            MenuBarTaskState::Settled(MenuBarTaskOutcome::Success)
        );
        assert_eq!(snap.tasks[0].duration_ms, Some(150));
    }

    #[test]
    fn failures_and_stops_are_distinct_and_never_count_as_completed() {
        let mut model = MenuBarModel::default();
        model.set_enabled(true, 0);
        model.start(running("a", "main", "ds-web"), 0);
        model.start(running("b", "main", "tide"), 1);
        model.finish(&key("a", "main"), MenuBarTaskOutcome::Failed, Some(10), 10);
        model.finish(&key("b", "main"), MenuBarTaskOutcome::Stopped, Some(11), 11);
        model.advance(11 + SETTLE_DELAY_MS);
        let snap = model.snapshot();
        assert_eq!(snap.phase, Some(MenuBarPhase::Failure));
        assert_eq!(
            (
                snap.completed,
                snap.failed,
                snap.stopped,
                snap.total,
                snap.failed + snap.stopped
            ),
            (0, 1, 1, 2, 2)
        );
    }

    #[test]
    fn new_task_during_hold_starts_a_fresh_batch() {
        let mut model = MenuBarModel::default();
        model.set_enabled(true, 0);
        model.start(running("a", "main", "ds-web"), 0);
        model.finish(&key("a", "main"), MenuBarTaskOutcome::Success, Some(10), 10);
        model.advance(10 + SETTLE_DELAY_MS);
        model.start(running("b", "main", "tide"), 2000);
        let snap = model.snapshot();
        assert_eq!(
            (snap.completed, snap.running, snap.total, snap.phase),
            (1, 1, 2, Some(MenuBarPhase::Running))
        );
        assert_eq!(snap.visual_state(), MenuBarVisualState::Loading);
        assert_eq!(snap.tasks[0].key.chat_id, "a");
        assert_eq!(
            snap.tasks[0].state,
            MenuBarTaskState::Settled(MenuBarTaskOutcome::Success)
        );
        assert_eq!(snap.tasks[0].duration_ms, Some(10));
        assert_eq!(snap.tasks[1].key.chat_id, "b");
    }

    #[test]
    fn hidden_mode_keeps_live_work_and_preserves_rows() {
        let mut model = MenuBarModel::default();
        model.set_enabled(true, 0);
        model.queue(queued("q", "main", "ds-web"), 0);
        model.start(running("a", "main", "ds-web"), 1);
        assert_eq!(model.snapshot().visual_state(), MenuBarVisualState::Loading);
        model.finish(&key("a", "main"), MenuBarTaskOutcome::Success, Some(3), 3);
        model.set_enabled(false, 4);
        assert_eq!(model.snapshot().total, 0);
        assert_eq!(model.snapshot().visual_state(), MenuBarVisualState::Hidden);
        model.set_enabled(true, 5);
        assert_eq!(model.snapshot().visual_state(), MenuBarVisualState::Loading);
        let snap = model.snapshot();
        assert_eq!(
            (snap.running, snap.completed, snap.remaining, snap.total),
            (0, 1, 1, 2)
        );
        assert_eq!(snap.tasks[0].key.task_id, "q");
        assert_eq!(
            snap.tasks[1].state,
            MenuBarTaskState::Settled(MenuBarTaskOutcome::Success)
        );
    }

    #[test]
    fn menu_keeps_live_rows_and_caps_settled_rows_by_chat() {
        let mut model = MenuBarModel::default();
        model.set_enabled(true, 0);
        model.queue(queued("old", "main", "ds-web"), 0);
        for index in 0..40 {
            let id = format!("n{index}");
            model.start(running(&id, "second", "tide"), index as u64 + 1);
            model.finish(
                &key(&id, "second"),
                MenuBarTaskOutcome::Success,
                Some(1),
                index as u64 + 2,
            );
        }
        let snap = model.snapshot();
        assert_eq!(snap.tasks.len(), MAX_MENU_TASKS);
        assert_eq!(snap.tasks[0].key.task_id, "old");
        assert_eq!(snap.tasks[0].state, MenuBarTaskState::Queued);
        assert_eq!(
            (snap.total, snap.completed, snap.remaining, snap.hidden),
            (41, 40, 1, 33)
        );
    }

    #[test]
    fn menu_caps_a_large_queue_without_losing_the_remaining_count() {
        let mut model = MenuBarModel::default();
        model.set_enabled(true, 0);
        for index in 0..10 {
            let id = format!("q{index}");
            model.queue(queued(&id, "main", "ds-web"), index as u64);
        }
        let snap = model.snapshot();
        assert_eq!(snap.tasks.len(), MAX_MENU_TASKS);
        assert_eq!((snap.remaining, snap.total, snap.hidden), (10, 10, 2));
        assert!(snap.tasks.iter().all(|task| task.state == MenuBarTaskState::Queued));
    }

    #[test]
    fn remove_chat_drops_live_and_settled_rows_without_touching_other_tabs() {
        let mut model = MenuBarModel::default();
        model.set_enabled(true, 0);
        model.start(
            running_task("main", "done", "t1", "run-done", "ds-web", 1),
            0,
        );
        model.finish(
            &task_key("main", "done", "t1", "run-done"),
            MenuBarTaskOutcome::Success,
            Some(10),
            10,
        );
        model.start(
            running_task("main", "live", "t2", "run-live", "ds-web", 2),
            11,
        );
        model.queue(queued_task("main", "queued", "t3", "ds-web", 3), 12);

        assert!(model.remove_chat("main", "done", 1, 20));
        let snap = model.snapshot();
        assert_eq!((snap.total, snap.tasks.len()), (2, 2));
        assert!(snap.tasks.iter().all(|task| task.key.chat_id != "done"));

        assert!(!model.remove_chat("main", "live", 1, 21));
        let snap = model.snapshot();
        assert!(snap.tasks.iter().any(|task| task.key.chat_id == "live"));
        assert!(model.remove_chat("main", "live", 2, 22));
        assert!(!model.finish(
            &task_key("main", "live", "t2", "run-live"),
            MenuBarTaskOutcome::Stopped,
            None,
            23
        ));
        let snap = model.snapshot();
        assert_eq!((snap.total, snap.remaining), (1, 1));
        assert_eq!(snap.tasks[0].key.chat_id, "queued");
    }

    #[test]
    fn closed_revision_rejects_delayed_queue_or_start_until_new_tab_work() {
        let mut model = MenuBarModel::default();
        model.set_enabled(true, 0);
        model.queue(queued_task("main", "chat", "q1", "ds-web", 1), 0);
        model.start(
            running_task("main", "chat", "q1", "run-1", "ds-web", 2),
            1,
        );
        assert!(model.remove_chat("main", "chat", 3, 2));
        assert!(!model.queue(queued_task("main", "chat", "q2", "ds-web", 2), 3));
        assert!(!model.start(
            running_task("main", "chat", "q2", "run-2", "ds-web", 3),
            4
        ));
        assert_eq!(model.snapshot().total, 0);

        assert!(model.queue(queued_task("main", "chat", "q3", "ds-web", 4), 5));
        let snap = model.snapshot();
        assert_eq!((snap.remaining, snap.total, snap.tasks.len()), (1, 1, 1));
        assert_eq!(snap.tasks[0].key.task_id, "q3");
    }

    #[test]
    fn owner_removal_drops_live_and_settled_rows() {
        let mut model = MenuBarModel::default();
        model.set_enabled(true, 0);
        model.start(running("a", "closed", "tide"), 1);
        model.finish(&key("a", "closed"), MenuBarTaskOutcome::Stopped, None, 10);
        model.queue(queued("q", "closed", "ds-web"), 11);
        model.start(running("other", "open", "ds-web"), 12);
        assert_eq!(model.snapshot().total, 3);
        model.remove_owner("closed", 20);
        let snap = model.snapshot();
        assert_eq!((snap.total, snap.tasks.len()), (1, 1));
        assert_eq!(snap.tasks[0].key.owner, "open");
        assert_eq!(snap.tasks[0].state, MenuBarTaskState::Running);
    }

    #[test]
    fn completed_rows_remain_until_cleared() {
        let mut model = MenuBarModel::default();
        model.set_enabled(true, 0);
        model.start(running("a", "main", "ds-web"), 0);
        model.finish(&key("a", "main"), MenuBarTaskOutcome::Success, Some(1_000), 1_000);
        model.advance(1_000 + SETTLE_DELAY_MS);
        model.advance(1_000 + SETTLE_DELAY_MS + OUTCOME_HOLD_MS);

        model.start(running("b", "main", "tide"), 3_100);
        model.finish(&key("b", "main"), MenuBarTaskOutcome::Failed, Some(2_000), 5_100);
        model.advance(5_100 + SETTLE_DELAY_MS);
        assert_eq!(model.snapshot().phase, Some(MenuBarPhase::Failure));
        model.advance(5_100 + SETTLE_DELAY_MS + OUTCOME_HOLD_MS);

        let snap = model.snapshot();
        assert_eq!(snap.phase, None);
        assert_eq!(snap.visual_state(), MenuBarVisualState::Idle);
        assert_eq!(
            (snap.completed, snap.failed, snap.total, snap.tasks.len()),
            (1, 1, 2, 2)
        );
        assert_eq!(snap.tasks[0].key.task_id, "a");
        assert_eq!(snap.tasks[1].key.task_id, "b");
        assert_eq!(snap.tasks[0].duration_ms, Some(1_000));
        assert_eq!(snap.tasks[1].duration_ms, Some(2_000));

        model.clear();
        assert_eq!(model.snapshot().total, 0);
        assert!(model.snapshot().tasks.is_empty());
    }

    #[test]
    fn previous_failures_do_not_tint_a_later_success_outcome() {
        let mut model = MenuBarModel::default();
        model.set_enabled(true, 0);
        model.start(running("a", "main", "ds-web"), 0);
        model.finish(&key("a", "main"), MenuBarTaskOutcome::Failed, Some(10), 10);
        model.advance(10 + SETTLE_DELAY_MS);
        model.advance(10 + SETTLE_DELAY_MS + OUTCOME_HOLD_MS);
        assert_eq!(model.snapshot().visual_state(), MenuBarVisualState::Idle);

        model.start(running("b", "main", "tide"), 3_000);
        model.finish(&key("b", "main"), MenuBarTaskOutcome::Success, Some(60), 3_060);
        model.advance(3_060 + SETTLE_DELAY_MS);
        let snap = model.snapshot();
        assert_eq!(snap.phase, Some(MenuBarPhase::Success));
        assert_eq!(snap.visual_state(), MenuBarVisualState::Success);
        assert_eq!((snap.completed, snap.failed, snap.total), (1, 1, 2));
    }

    #[test]
    fn display_text_is_cleaned_and_bounded() {
        let input = MenuBarTaskInput::from_request(
            "main",
            "c",
            "r",
            "/work/ds-web",
            "codex",
            None,
            Some(&MenuBarTaskDisplay {
                id: "task-c".into(),
                summary: format!("first\nline{}", "x".repeat(200)),
                project_name: "ds-web".into(),
                title: "Review".into(),
                revision: 9,
            }),
        );
        assert!(!input.summary.contains('\n'));
        assert_eq!(input.summary.chars().count(), MAX_SUMMARY_CHARS);
        assert_eq!(input.project_name, "ds-web");
        assert_eq!(input.key.task_id, "task-c");
        assert_eq!(input.revision, 9);
    }

    fn favorite(path: &str, name: &str, added_at: i64) -> crate::commands::theme::FavoriteFile {
        crate::commands::theme::FavoriteFile {
            path: path.into(),
            name: name.into(),
            added_at,
        }
    }

    fn at(seconds: u64) -> Option<std::time::SystemTime> {
        Some(std::time::UNIX_EPOCH + std::time::Duration::from_secs(seconds))
    }

    #[test]
    fn favorite_selection_uses_newest_edit_time_and_skips_missing_files() {
        let favorites = vec![
            favorite("/repo/a.ts", "a.ts", 3),
            favorite("/repo/b.ts", "b.ts", 2),
            favorite("/repo/c.ts", "c.ts", 1),
            favorite("/repo/d.ts", "d.ts", 0),
            favorite("/repo/deleted.ts", "deleted.ts", 9),
        ];
        let picked = select_recent_favorites(&favorites, MAX_MENU_FAVORITE_FILES, |path| match path.to_str().unwrap() {
            "/repo/a.ts" => at(100),
            "/repo/b.ts" => at(500),
            "/repo/c.ts" => at(400),
            "/repo/d.ts" => at(300),
            _ => None,
        });
        let names: Vec<&str> = picked.iter().map(|file| file.name.as_str()).collect();
        assert_eq!(names, vec!["b.ts", "c.ts", "d.ts", "a.ts"]);
    }

    #[test]
    fn favorite_selection_keeps_session_order_for_equal_edit_times() {
        let favorites = vec![
            favorite("/repo/first-added.ts", "first-added.ts", 2),
            favorite("/repo/second-added.ts", "second-added.ts", 1),
        ];
        let picked = select_recent_favorites(&favorites, MAX_MENU_FAVORITE_FILES, |_| at(100));
        let names: Vec<&str> = picked.iter().map(|file| file.name.as_str()).collect();
        assert_eq!(names, vec!["first-added.ts", "second-added.ts"]);
    }

    fn window(label: &str, focused: bool, visible: bool, minimized: bool) -> WindowCandidate {
        WindowCandidate {
            label: label.into(),
            focused,
            visible,
            minimized,
        }
    }

    #[test]
    fn frontmost_window_prefers_focus_then_last_focused_then_visible() {
        let windows = vec![
            window("main", false, true, false),
            window("win-2", false, true, false),
        ];
        assert_eq!(
            pick_frontmost_window(
                &[windows[0].clone(), window("win-2", true, true, false)],
                Some("main")
            )
            .as_deref(),
            Some("win-2")
        );
        // Menu open while Tide is in the background: no webview reports focus.
        assert_eq!(
            pick_frontmost_window(&windows, Some("main")).as_deref(),
            Some("main")
        );
        assert_eq!(
            pick_frontmost_window(&windows, None).as_deref(),
            Some("main")
        );
        // A minimized last-focused window yields to the visible one.
        let minimized = vec![
            window("main", false, true, true),
            window("win-2", false, true, false),
        ];
        assert_eq!(
            pick_frontmost_window(&minimized, Some("main")).as_deref(),
            Some("win-2")
        );
        // Stale last-focused label falls back cleanly.
        assert_eq!(
            pick_frontmost_window(&windows, Some("gone")).as_deref(),
            Some("main")
        );
        assert_eq!(pick_frontmost_window(&[], Some("main")), None);
    }
}
