//! Single entry point for child processes.
//!
//! Tide is a GUI-subsystem program (`windows_subsystem = "windows"`), so on Windows every time it
//! launches a console program (git / formatter / taskkill) the OS opens a new console window for
//! it — visible as "a black box flashing on every git call". All child processes build their
//! Command here, which always adds `CREATE_NO_WINDOW`.

use std::process::Command;

/// CREATE_NO_WINDOW: do not create a console window
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Build a Command that never pops a console
pub fn command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut cmd = Command::new(program);
    hide_console(&mut cmd);
    cmd
}

/// Add "no console popup" to an already built Command (for cases that wire up their own pipes)
pub fn hide_console(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    {
        let _ = cmd;
    }
}

/// Callers supply a fixed system URI or a validated URL. Never pass it through cmd.exe.
#[cfg(windows)]
pub(crate) fn open_uri(uri: &str) -> bool {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};

    let target: Vec<u16> = uri.encode_utf16().chain([0]).collect();
    // SAFETY: target is NUL-terminated and lives through the call. Optional pointers are null.
    let result = unsafe {
        ShellExecuteW(null_mut(), null(), target.as_ptr(), null(), null(), SW_SHOWNORMAL)
    };
    (result as isize) > 32
}
