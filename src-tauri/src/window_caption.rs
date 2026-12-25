//! Main-thread ownership of the overlay caption. No Wry inset or persistent timer.
use block2::RcBlock;
use dispatch2::DispatchQueue;
use objc2::{
    rc::{Retained, Weak},
    runtime::{AnyObject, ProtocolObject},
};
use objc2_app_kit::*;
use objc2_foundation::{NSNotificationCenter, NSNotificationName, NSObjectProtocol, NSRect};
use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    rc::Rc,
    sync::atomic::{AtomicU64, Ordering},
};
use tauri::WindowEvent;

// Window coordinates in points, measured from the top. See index.css and WorkspaceChrome.mac.test.
const CENTER: f64 = 24.0;
const LEFT: f64 = 32.0;
// Shell inset + activity rail + project label padding, in window points.
const NAV_LEFT: f64 = 68.0;

fn caption_left(navigation: bool) -> f64 {
    if navigation {
        NAV_LEFT
    } else {
        LEFT
    }
}

fn target(mut rect: NSRect, top: f64, x: f64, scale: f64) -> Option<NSRect> {
    let snap = |v: f64| (v * scale).round() / scale;
    let y = snap(top - CENTER - rect.size.height / 2.);
    let x = snap(x);
    if (rect.origin.x - x).abs().max((rect.origin.y - y).abs()) * scale <= 0.5 {
        return None;
    }
    rect.origin.x = x;
    rect.origin.y = y;
    Some(rect)
}

fn bounds(view: &NSView) -> NSRect {
    view.convertRect_toView(view.bounds(), None)
}

fn buttons<T>(get: impl Fn(NSWindowButton) -> Option<T>) -> Option<[T; 3]> {
    Some([
        get(NSWindowButton::CloseButton)?,
        get(NSWindowButton::MiniaturizeButton)?,
        get(NSWindowButton::ZoomButton)?,
    ])
}

fn align(
    window: &NSWindow,
    lights: &[Retained<NSButton>; 3],
    container: &NSView,
    spacing: &Cell<Option<f64>>,
    left: f64,
) -> Option<bool> {
    // All superviews here belong to the live window hierarchy on the AppKit thread.
    let scale = window.backingScaleFactor();
    let top = window.frame().size.height;
    let first = bounds(&lights[0]);
    // A partial AppKit reset can temporarily change just one gap. Reuse the last
    // consistent system spacing until all three buttons agree again.
    let middle = bounds(&lights[1]).origin.x;
    let gap = middle - first.origin.x;
    let other = bounds(&lights[2]).origin.x - middle;
    if gap >= first.size.width && (gap - other).abs() * scale <= 1. {
        spacing.set(Some(gap));
    }
    let spacing = spacing.get()?;
    if spacing < first.size.width || first.size.height <= 0. || top < 2. * CENTER {
        return None;
    }
    // Keep the complete hit regions inside the native title bar, including on flipped views.
    let mut bar = bounds(container);
    let height = 2. * CENTER;
    let resized = (bar.size.height - height)
        .abs()
        .max((bar.origin.y + bar.size.height - top).abs())
        * scale
        > 0.5;
    if resized {
        bar.size.height = height;
        bar.origin.y = top - height;
        container.setFrame(unsafe { container.superview() }?.convertRect_fromView(bar, None));
        container.layoutSubtreeIfNeeded();
    }
    let mut changed = resized;
    for (i, button) in lights.iter().enumerate() {
        let current = bounds(button);
        let x = left + spacing * i as f64;
        let dest = target(current, top, x, scale);
        if let Some(rect) = dest {
            let parent = unsafe { button.superview() }?;
            button.setFrameOrigin(parent.convertRect_fromView(rect, None).origin);
            changed = true;
            #[cfg(debug_assertions)]
            if std::env::var_os("TIDE_DEBUG_CAPTION").is_some() {
                eprintln!(
                    "caption {i} @ {scale}x: {current:?} -> {:?}",
                    bounds(button)
                );
            }
        }
        crate::window_cursor::install(window, button, resized || dest.is_some());
    }
    Some(changed)
}

type Token = Retained<ProtocolObject<dyn NSObjectProtocol>>;
#[derive(Default)]
struct Observers(Vec<Token>);
impl Drop for Observers {
    fn drop(&mut self) {
        let center = NSNotificationCenter::defaultCenter();
        for token in &self.0 {
            // Every token came from this center on the main thread.
            unsafe { center.removeObserver((**token).as_ref()) };
        }
    }
}

#[derive(Default)]
struct Gate {
    pending: Cell<bool>,
    applying: Cell<bool>,
    transition: Cell<bool>,
}
impl Gate {
    fn begin_apply(&self) -> bool {
        !self.transition.get() && !self.applying.replace(true)
    }

    fn enqueue(&self) -> bool {
        !self.transition.get() && !self.applying.get() && !self.pending.replace(true)
    }
}

struct Caption {
    id: u64,
    navigation: Cell<bool>,
    window: Weak<NSWindow>,
    spacing: Cell<Option<f64>>,
    gate: Gate,
    _events: Observers,
    frames: RefCell<(Vec<Weak<NSView>>, Observers)>,
}

thread_local! {
    static WINDOWS: RefCell<HashMap<String,Rc<Caption>>> = RefCell::new(HashMap::new());
}

fn lookup(id: u64) -> Option<Rc<Caption>> {
    WINDOWS.with(|all| all.borrow().values().find(|c| c.id == id).cloned())
}

impl Observers {
    fn watch(
        &mut self,
        object: &AnyObject,
        name: &NSNotificationName,
        id: u64,
        notify: fn(&Caption),
    ) {
        // AppKit delivers these view/window notifications synchronously on the main thread.
        // Capture only the generation so a queued callback cannot keep a window alive.
        let block = RcBlock::new(move |_| {
            if let Some(c) = lookup(id) {
                notify(&c);
            }
        });
        self.0.push(unsafe {
            NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
                Some(name),
                Some(object),
                None,
                &block,
            )
        });
    }
}

impl Caption {
    fn moved(&self) {
        // AppKit can reset the title bar during drag tracking. The main queue may
        // run after that frame is visible, even if a frame observer already queued work.
        if self.apply() {
            self.schedule(false);
        }
    }

    fn schedule(&self, retry: bool) {
        if !self.gate.enqueue() {
            return;
        }
        let id = self.id;
        DispatchQueue::main().exec_async(move || {
            if let Some(c) = lookup(id) {
                c.gate.pending.set(false);
                if c.apply() && retry {
                    c.schedule(false);
                }
            }
        });
    }

    fn layout(&self, window: &NSWindow) -> Option<bool> {
        let lights = buttons(|kind| window.standardWindowButton(kind))?;
        // Read and retain both parents synchronously while the window owns the buttons.
        let parent = unsafe { lights[0].superview() }?;
        let container = unsafe { parent.superview() }?;
        // AppKit may replace the entire title bar during a fullscreen transition.
        let views: [&NSView; 5] = [&container, &parent, &lights[0], &lights[1], &lights[2]];
        let mut frames = self.frames.borrow_mut();
        if frames.0.len() != views.len()
            || frames
                .0
                .iter()
                .zip(views)
                .any(|(old, new)| !old.load().is_some_and(|view| std::ptr::eq(&*view, new)))
        {
            *frames = Default::default();
            for view in views {
                view.setPostsFrameChangedNotifications(true);
                frames.0.push(Weak::new(view));
                frames.1.watch(
                    view,
                    unsafe { NSViewFrameDidChangeNotification },
                    self.id,
                    |c| c.schedule(true),
                );
            }
        }
        drop(frames);
        align(
            window,
            &lights,
            &container,
            &self.spacing,
            caption_left(self.navigation.get()),
        )
    }

    fn apply(&self) -> bool {
        let Some(window) = self.window.load() else {
            return false;
        };
        if window.styleMask().contains(NSWindowStyleMask::FullScreen)
            || window.isMiniaturized()
            || !self.gate.begin_apply()
        {
            return false;
        }
        let retry = self.layout(&window).unwrap_or(true);
        self.gate.applying.set(false);
        retry
    }

    fn attach(window: &NSWindow, label: String, navigation: bool) {
        static NEXT: AtomicU64 = AtomicU64::new(1);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let mut events = Observers::default();
        // AppKit notification names are immutable framework globals.
        unsafe {
            events.watch(window, NSWindowDidMoveNotification, id, Caption::moved);
            for name in [
                NSWindowDidDeminiaturizeNotification,
                NSWindowDidEndLiveResizeNotification,
                NSWindowDidChangeScreenNotification,
                NSWindowDidChangeBackingPropertiesNotification,
                NSWindowDidChangeOcclusionStateNotification,
            ] {
                events.watch(window, name, id, |c| c.schedule(true));
            }
            for name in [
                NSWindowWillEnterFullScreenNotification,
                NSWindowWillExitFullScreenNotification,
            ] {
                events.watch(window, name, id, |c| c.gate.transition.set(true));
            }
            for name in [
                NSWindowDidEnterFullScreenNotification,
                NSWindowDidExitFullScreenNotification,
            ] {
                events.watch(window, name, id, |c| {
                    c.gate.transition.set(false);
                    c.schedule(true);
                });
            }
        }
        let caption = Rc::new(Self {
            id,
            navigation: Cell::new(navigation),
            window: Weak::new(window),
            spacing: Cell::new(None),
            gate: Gate::default(),
            _events: events,
            frames: Default::default(),
        });
        WINDOWS.with(|all| all.borrow_mut().insert(label, caption.clone()));
        caption.apply();
        caption.schedule(true);
    }
}

pub fn set_navigation(window: &tauri::Window, navigation: bool) -> tauri::Result<()> {
    let label = window.label().to_owned();
    window.run_on_main_thread(move || {
        let caption = WINDOWS.with(|all| all.borrow().get(&label).cloned());
        if let Some(caption) = caption {
            if caption.navigation.replace(navigation) != navigation {
                caption.schedule(true);
            }
        }
    })
}

pub fn show(window: &tauri::WebviewWindow, navigation: bool) -> tauri::Result<()> {
    let handle = window.clone();
    window.run_on_main_thread(move || {
        if let Ok(ptr) = handle.ns_window() {
            // The live Tauri window owns this NSWindow for the duration of attachment.
            Caption::attach(
                unsafe { &*ptr.cast::<NSWindow>() },
                handle.label().to_owned(),
                navigation,
            );
        }
        let _ = handle.show();
    })
}

pub fn on_event(window: &tauri::Window, event: &WindowEvent) {
    let destroy = matches!(event, WindowEvent::Destroyed);
    if !destroy
        && !matches!(
            event,
            WindowEvent::Focused(true)
                | WindowEvent::Resized(_)
                | WindowEvent::ScaleFactorChanged { .. }
                | WindowEvent::ThemeChanged(_)
        )
    {
        return;
    }
    let label = window.label().to_owned();
    let _ = window.run_on_main_thread(move || {
        WINDOWS.with(|all| {
            if destroy {
                all.borrow_mut().remove(&label);
            } else if let Some(c) = all.borrow().get(&label) {
                c.schedule(true);
            }
        })
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use objc2_foundation::{NSPoint, NSSize};

    #[test]
    fn restores_default_frames_without_accumulating_pixel_rounding() {
        for scale in [1., 1.25, 1.5, 2.] {
            for height in [12., 13., 14., 16.] {
                for i in 0..3 {
                    let x = LEFT + i as f64 * 20.;
                    let rect = NSRect::new(
                        NSPoint::new(8. + 20. * i as f64, 820.),
                        NSSize::new(14., height),
                    );
                    let fixed = target(rect, 840., x, scale).expect("restore AppKit default");
                    assert_eq!(fixed.size, rect.size);
                    assert!((fixed.origin.x - x).abs() * scale <= 0.51);
                    assert!((840. - fixed.origin.y - height / 2. - CENTER).abs() * scale <= 0.51);
                    assert!(target(fixed, 840., x, scale).is_none());
                }
            }
        }
    }

    #[test]
    fn toggling_navigation_moves_the_native_group_without_resizing_it() {
        for i in 0..3 {
            let x = caption_left(false) + i as f64 * 23.;
            let rect = NSRect::new(NSPoint::new(x, 809.), NSSize::new(14., 14.));
            let shifted = target(rect, 840., caption_left(true) + i as f64 * 23., 2.).unwrap();
            assert_eq!(shifted.origin.x - x, 36.);
            assert_eq!(shifted.origin.y, rect.origin.y);
            assert_eq!(shifted.size, rect.size);
            assert_eq!(target(shifted, 840., x, 2.), Some(rect));
        }
    }

    #[test]
    fn missing_button_skips_the_entire_group() {
        assert!(buttons(|kind| (kind != NSWindowButton::ZoomButton).then_some(kind)).is_none());
    }

    #[test]
    fn drag_can_align_before_queued_frame_work_without_reentering_layout() {
        let gate = Gate::default();
        assert!(gate.enqueue());
        assert!(gate.begin_apply());
        assert!(!gate.begin_apply());
        gate.applying.set(false);
        assert!(gate.pending.get());
        assert!(!gate.enqueue());
        gate.transition.set(true);
        assert!(!gate.begin_apply());
        gate.transition.set(false);
        assert!(gate.begin_apply());
    }

    #[test]
    fn coalesces_resize_and_ignores_own_frame_notifications_and_transitions() {
        let gate = Gate::default();
        assert!(gate.enqueue());
        assert!(!gate.enqueue());
        gate.pending.set(false);
        gate.applying.set(true);
        assert!(!gate.enqueue());
        gate.applying.set(false);
        gate.transition.set(true);
        assert!(!gate.enqueue());
        gate.transition.set(false);
        assert!(gate.enqueue());
        assert!(lookup(0).is_none());
    }
}
