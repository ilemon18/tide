#[tauri::command]
pub fn app_memory_bytes() -> Option<u64> {
    current_resident_bytes()
}

/// One-shot logical origin for the macOS title-bar drag. Both values are read together before the
/// pointer starts moving, so a display scale change cannot mix an old physical origin with a new
/// factor. The frontend adds pointer deltas in logical points and never re-anchors mid-drag.
fn logical_window_origin(position: tauri::PhysicalPosition<i32>, scale: f64) -> (f64, f64) {
    let logical = position.to_logical::<f64>(scale);
    (logical.x, logical.y)
}

#[tauri::command]
pub fn window_drag_origin(window: tauri::Window) -> Result<(f64, f64), String> {
    let scale = window.scale_factor().map_err(|error| error.to_string())?;
    let position = window.outer_position().map_err(|error| error.to_string())?;
    Ok(logical_window_origin(position, scale))
}

#[cfg(target_os = "linux")]
fn current_resident_bytes() -> Option<u64> {
    std::fs::read_to_string("/proc/self/status")
        .ok()
        .and_then(|status| parse_linux_resident_kib(&status))
        .map(|kib| kib.saturating_mul(1024))
}

#[cfg(target_os = "linux")]
fn parse_linux_resident_kib(status: &str) -> Option<u64> {
    status.lines().find_map(|line| {
        line.strip_prefix("VmRSS:")?
            .split_whitespace()
            .next()?
            .parse::<u64>()
            .ok()
    })
}

#[cfg(target_os = "macos")]
fn current_resident_bytes() -> Option<u64> {
    #[repr(C)]
    struct TimeValue {
        seconds: i32,
        microseconds: i32,
    }

    #[repr(C)]
    #[allow(dead_code)] // Fields not read by Tide still preserve the Mach ABI layout.
    struct MachTaskBasicInfo {
        virtual_size: u64,
        resident_size: u64,
        resident_size_max: u64,
        user_time: TimeValue,
        system_time: TimeValue,
        policy: i32,
        suspend_count: i32,
    }

    const MACH_TASK_BASIC_INFO: i32 = 20;
    #[link(name = "System")]
    unsafe extern "C" {
        #[link_name = "mach_task_self_"]
        static MACH_TASK_SELF: u32;
        fn task_info(task: u32, flavor: i32, info: *mut i32, count: *mut u32) -> i32;
    }

    let mut info = MachTaskBasicInfo {
        virtual_size: 0,
        resident_size: 0,
        resident_size_max: 0,
        user_time: TimeValue { seconds: 0, microseconds: 0 },
        system_time: TimeValue { seconds: 0, microseconds: 0 },
        policy: 0,
        suspend_count: 0,
    };
    let mut count = (std::mem::size_of::<MachTaskBasicInfo>() / std::mem::size_of::<u32>()) as u32;
    let result = unsafe {
        task_info(
            MACH_TASK_SELF,
            MACH_TASK_BASIC_INFO,
            &mut info as *mut MachTaskBasicInfo as *mut i32,
            &mut count,
        )
    };
    (result == 0).then_some(info.resident_size)
}

#[cfg(windows)]
fn current_resident_bytes() -> Option<u64> {
    use std::ffi::c_void;

    #[repr(C)]
    #[allow(dead_code)] // The API requires the complete extended counters structure.
    struct ProcessMemoryCountersEx {
        cb: u32,
        page_fault_count: u32,
        peak_working_set_size: usize,
        working_set_size: usize,
        quota_peak_paged_pool_usage: usize,
        quota_paged_pool_usage: usize,
        quota_peak_non_paged_pool_usage: usize,
        quota_non_paged_pool_usage: usize,
        pagefile_usage: usize,
        peak_pagefile_usage: usize,
        private_usage: usize,
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        #[link_name = "GetCurrentProcess"]
        fn get_current_process() -> *mut c_void;
    }
    #[link(name = "psapi")]
    unsafe extern "system" {
        #[link_name = "GetProcessMemoryInfo"]
        fn get_process_memory_info(process: *mut c_void, counters: *mut ProcessMemoryCountersEx, size: u32) -> i32;
    }

    let mut counters = ProcessMemoryCountersEx {
        cb: std::mem::size_of::<ProcessMemoryCountersEx>() as u32,
        page_fault_count: 0,
        peak_working_set_size: 0,
        working_set_size: 0,
        quota_peak_paged_pool_usage: 0,
        quota_paged_pool_usage: 0,
        quota_peak_non_paged_pool_usage: 0,
        quota_non_paged_pool_usage: 0,
        pagefile_usage: 0,
        peak_pagefile_usage: 0,
        private_usage: 0,
    };
    let counters_size = counters.cb;
    let ok = unsafe { get_process_memory_info(get_current_process(), &mut counters, counters_size) };
    (ok != 0).then_some(counters.working_set_size as u64)
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
fn current_resident_bytes() -> Option<u64> {
    None
}

#[cfg(test)]
mod tests {
    use super::logical_window_origin;
    use tauri::PhysicalPosition;

    #[test]
    fn window_drag_origin_converts_retina_physical_position_to_logical_points() {
        let position = PhysicalPosition::new(240, 480);
        assert_eq!(logical_window_origin(position, 2.0), (120.0, 240.0));
    }

    #[test]
    fn window_drag_origin_keeps_negative_display_coordinates() {
        let position = PhysicalPosition::new(-300, -200);
        assert_eq!(logical_window_origin(position, 1.0), (-300.0, -200.0));
    }
}
