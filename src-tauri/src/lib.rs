#[cfg(target_os = "macos")]
#[path = "skin/macos.rs"]
mod platform;

#[path = "skin/core.rs"]
mod skin_core;

#[cfg(target_os = "windows")]
#[path = "skin/windows.rs"]
mod platform;

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
mod platform {
    pub fn run() {
        panic!("Codex Skin Switcher currently supports Windows and macOS only");
    }
}

pub fn run() {
    platform::run()
}
