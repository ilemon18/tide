//! Native caption cursor rectangles and zoom button placement; AppKit owns drawing and actions.

#[cfg(target_os = "macos")]
mod mac {
    use objc2::runtime::{AnyClass, AnyObject, ClassBuilder, Sel};
    use objc2::{msg_send, sel};
    use objc2_app_kit::{NSButton, NSCursor, NSWindow};
    use objc2_foundation::{NSPoint, NSRect};
    use std::ffi::CString;

    const CLASS_PREFIX: &[u8] = b"TideCaptionPointer_";

    /// A shared, ivar-free subclass per native button class; never modify AppKit classes globally.
    fn cursor_class(base: &AnyClass, zoom: bool) -> Option<&'static AnyClass> {
        let name = CString::new(format!(
            "TideCaptionPointer_{}{}",
            if zoom { "Zoom_" } else { "" },
            base.name().to_string_lossy()
        ))
        .ok()?;
        if let Some(class) = AnyClass::get(&name) {
            return Some(class);
        }
        let mut builder = ClassBuilder::new(&name, base)?;
        // The original object's allocation must remain valid after switching to this subclass.
        unsafe {
            builder.add_method(
                sel!(resetCursorRects),
                reset_cursor_rects as unsafe extern "C-unwind" fn(*mut AnyObject, Sel),
            );
            if zoom {
                builder.add_method(
                    sel!(setFrame:),
                    set_frame as unsafe extern "C-unwind" fn(*mut AnyObject, Sel, NSRect),
                );
                builder.add_method(
                    sel!(setFrameOrigin:),
                    set_origin as unsafe extern "C-unwind" fn(*mut AnyObject, Sel, NSPoint),
                );
            }
        }
        Some(builder.register())
    }

    fn native_parent(mut class: &AnyClass) -> Option<&AnyClass> {
        loop {
            if class.name().to_bytes().starts_with(CLASS_PREFIX) {
                return class.superclass();
            }
            class = class.superclass()?;
        }
    }

    // Skip redundant writes to the pinned zoom button during title bar layout.
    // Forward size changes and fullscreen geometry to AppKit.
    unsafe extern "C-unwind" fn set_frame(this: *mut AnyObject, _: Sel, mut frame: NSRect) {
        let object = unsafe { &*this };
        let Some(parent) = native_parent(object.class()) else {
            return;
        };
        let button = unsafe { &*this.cast::<NSButton>() };
        if let Some(origin) = crate::window_caption::zoom_origin(button, frame.size) {
            frame.origin = origin;
            if frame == button.frame() {
                return;
            }
        }
        let _: () = unsafe { msg_send![super(object, parent), setFrame: frame] };
    }

    unsafe extern "C-unwind" fn set_origin(this: *mut AnyObject, _: Sel, origin: NSPoint) {
        let object = unsafe { &*this };
        let Some(parent) = native_parent(object.class()) else {
            return;
        };
        let button = unsafe { &*this.cast::<NSButton>() };
        let current = button.frame();
        let origin = match crate::window_caption::zoom_origin(button, current.size) {
            Some(pinned) if pinned == current.origin => return,
            Some(pinned) => pinned,
            None => origin,
        };
        let _: () = unsafe { msg_send![super(object, parent), setFrameOrigin: origin] };
    }

    /// AppKit calls this again after redraw/resize/focus; a transient mouse-enter cursor would be reset.
    unsafe extern "C-unwind" fn reset_cursor_rects(this: *mut AnyObject, _cmd: Sel) {
        let this = unsafe { &*this };
        let Some(parent) = native_parent(this.class()) else {
            return;
        };
        let _: () = unsafe { msg_send![super(this, parent), resetCursorRects] };
        // This method is installed only on native NSButton subclasses, on AppKit's main thread.
        let button = unsafe { &*(this as *const AnyObject as *const NSButton) };
        let cursor = if button.isEnabled() {
            NSCursor::pointingHandCursor()
        } else {
            NSCursor::operationNotAllowedCursor()
        };
        button.addCursorRect_cursor(button.bounds(), &cursor);
    }

    pub fn install(native: &NSWindow, button: &NSButton, moved: bool, zoom: bool) {
        unsafe {
            let object = &*(std::ptr::from_ref(button) as *const AnyObject);
            if native_parent(object.class()).is_none() {
                let Some(class) = cursor_class(object.class(), zoom) else {
                    return;
                };
                // No ivars added. Preserve all native button actions.
                AnyObject::set_class(object, class);
            } else if !moved {
                return;
            }
            native.invalidateCursorRectsForView(button);
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use objc2::ClassType;
        use objc2_foundation::NSObject;

        #[test]
        fn cursor_subclass_reuses_registration_and_preserves_native_instance_layout() {
            // Objective-C runtime only: no NSApplication, windows or GUI automation.
            let base = NSObject::class();
            let class = cursor_class(base, false).expect("register cursor subclass");
            assert_eq!(class.instance_size(), base.instance_size());
            assert!(std::ptr::eq(
                class.superclass().expect("native parent"),
                base
            ));
            assert!(std::ptr::eq(
                cursor_class(base, false).expect("reuse registration"),
                class
            ));
            assert!(std::ptr::eq(
                native_parent(class).expect("find native parent"),
                base
            ));
            let zoom = cursor_class(base, true).expect("register zoom subclass");
            assert!(!std::ptr::eq(zoom, class));
            assert_eq!(zoom.instance_size(), base.instance_size());
            assert!(std::ptr::eq(native_parent(zoom).unwrap(), base));
            assert!(native_parent(base).is_none());
        }
    }
}

#[cfg(target_os = "macos")]
pub use mac::install;
