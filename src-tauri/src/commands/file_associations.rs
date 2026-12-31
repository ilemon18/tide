use crate::error::{AppError, AppResult};
use tauri::WebviewWindow;

fn association_error(error: std::io::Error) -> AppError {
    AppError::p("settings.fileAssociations", [("error", error.to_string())])
}

// The registration itself is the local preference. A settings import or startup
// must never publish capabilities on behalf of the user.
#[tauri::command(async)]
pub fn file_associations(window: WebviewWindow, enabled: Option<bool>) -> AppResult<bool> {
    #[cfg(windows)]
    if window.label() == "main" || window.label().starts_with("win-") {
        return windows::control(&window, enabled).map_err(association_error);
    }
    #[cfg(not(windows))]
    let _ = (window, enabled);
    Err(association_error(std::io::ErrorKind::PermissionDenied.into()))
}

#[tauri::command(async)]
pub fn open_default_apps(window: WebviewWindow) -> AppResult<()> {
    #[cfg(windows)]
    if window.label() == "main" || window.label().starts_with("win-") {
        let uri = windows::settings_uri(&window);
        if crate::proc::open_uri(uri) {
            return Ok(());
        }
    }
    #[cfg(not(windows))]
    let _ = window;
    Err(AppError::c("settings.openDefaultApps"))
}

#[cfg(windows)]
mod windows {
    use parking_lot::Mutex;
    use std::{ffi::OsString, io, path::Path, ptr::null};
    use tauri::{Manager, WebviewWindow};
    use windows_sys::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};
    use winreg::{enums::KEY_SET_VALUE, transaction::Transaction, RegKey, HKCU};

    const REGISTERED: &str = r"Software\RegisteredApplications";
    const EXTENSIONS: &str = "txt text md markdown mdx rst adoc asciidoc log csv tsv
        ini cfg conf config properties env json jsonc json5 ipynb yaml yml toml xml
        html htm css scss sass less js mjs cjs jsx ts mts cts tsx vue svelte astro
        rs py pyi pyx go mod sum java kt kts scala sc c h cc cpp cxx hpp hxx cs sql php phtml
        clj cljs cljc edn rb rake gemspec swift sh bash zsh fish bat cmd ps1 psm1
        lua pl pm ex exs erl hrl hs elm dart r tex bib lock";
    static LOCK: Mutex<()> = Mutex::new(());

    struct Registration {
        name: &'static str,
        prog_id: String,
        command: OsString,
    }

    fn optional<T>(value: io::Result<T>) -> io::Result<Option<T>> {
        match value {
            Ok(value) => Ok(Some(value)),
            Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(err) => Err(err),
        }
    }

    impl Registration {
        fn new(id: &str, exe: &Path) -> io::Result<Self> {
            let name = match id {
                "com.aitify.tide" => "Tide",
                "com.aitify.tide.dev" => "Tide Dev",
                _ => return Err(io::ErrorKind::InvalidInput.into()),
            };
            let mut command = OsString::from("\"");
            command.push(dunce::simplified(exe));
            command.push("\" \"%1\"");
            Ok(Self {
                name,
                prog_id: format!("{id}.Editor"),
                command,
            })
        }

        fn capabilities(&self) -> String {
            format!(r"Software\Classes\{}\Capabilities", self.prog_id)
        }

        fn enabled(&self, root: &RegKey) -> io::Result<bool> {
            let path: Option<String> = optional(
                root.open_subkey(REGISTERED)
                    .and_then(|apps| apps.get_value(self.name)),
            )?;
            Ok(path.is_some_and(|value| value.eq_ignore_ascii_case(&self.capabilities())))
        }

        // Publish a list in Windows Default apps, never write extension defaults
        // or Explorer's UserChoice. The transaction rolls back partial changes.
        fn set(&self, root: &RegKey, enabled: bool) -> io::Result<()> {
            let tx = Transaction::new()?;
            let caps = self.capabilities();
            let types = format!(r"{caps}\FileAssociations");
            let class = format!(r"Software\Classes\{}", self.prog_id);
            let open = format!(r"{class}\shell\open\command");
            let existing: Option<String> = optional(
                root.open_subkey_transacted(REGISTERED, &tx)
                    .and_then(|apps| apps.get_value(self.name)),
            )?;
            if existing
                .as_ref()
                .is_some_and(|value| !value.eq_ignore_ascii_case(&caps))
            {
                return Err(io::ErrorKind::AlreadyExists.into());
            }
            if enabled {
                let create = |path: &str| {
                    root.create_subkey_transacted_with_flags(path, &tx, KEY_SET_VALUE)
                        .map(|(key, _)| key)
                };
                create(&class)?.set_value("", &self.name)?;
                create(&open)?.set_value("", &self.command)?;
                let app = create(&caps)?;
                app.set_value("ApplicationName", &self.name)?;
                app.set_value("ApplicationDescription", &env!("CARGO_PKG_DESCRIPTION"))?;
                let files = create(&types)?;
                for ext in EXTENSIONS.split_ascii_whitespace() {
                    files.set_value(format!(".{ext}"), &self.prog_id)?;
                }
                create(REGISTERED)?.set_value(self.name, &caps)?;
            } else if existing.is_some() {
                root.open_subkey_transacted_with_flags(REGISTERED, &tx, KEY_SET_VALUE)?
                    .delete_value(self.name)?;
                // Keep the open command valid for defaults explicitly chosen in Windows.
                optional(root.delete_subkey_transacted(&types, &tx))?;
                optional(root.delete_subkey_transacted(&caps, &tx))?;
            }
            tx.commit()
        }
    }

    fn registration(window: &WebviewWindow) -> io::Result<Registration> {
        Registration::new(
            &window.app_handle().config().identifier,
            &std::env::current_exe()?,
        )
    }

    pub(super) fn control(window: &WebviewWindow, enabled: Option<bool>) -> io::Result<bool> {
        let app = registration(window)?;
        let _lock = LOCK.lock();
        if let Some(value) = enabled {
            app.set(HKCU, value)?;
            // SAFETY: SHCNE_ASSOCCHANGED takes no item pointers.
            unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED as i32, SHCNF_IDLIST, null(), null()) };
            Ok(value)
        } else {
            app.enabled(HKCU)
        }
    }

    pub(super) fn settings_uri(window: &WebviewWindow) -> &'static str {
        match registration(window) {
            Ok(app) if app.enabled(HKCU).unwrap_or(false) => match app.name {
                "Tide" => "ms-settings:defaultapps?registeredAppUser=Tide",
                _ => "ms-settings:defaultapps?registeredAppUser=Tide%20Dev",
            },
            _ => "ms-settings:defaultapps",
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        // Never exercise association writes against the real Classes hive.
        struct Fixture(String);

        impl Drop for Fixture {
            fn drop(&mut self) {
                let _ = HKCU.delete_subkey_all(&self.0);
            }
        }

        #[test]
        fn registration_is_opt_in_local_and_reversible() -> io::Result<()> {
            let fixture = Fixture(format!(r"Software\TideTest-{}", uuid::Uuid::new_v4()));
            let (root, _) = HKCU.create_subkey(&fixture.0)?;
            let path = Path::new(r"C:\Apps & Tools\Tide\tide.exe");
            let app = Registration::new("com.aitify.tide", path)?;
            let dev = Registration::new("com.aitify.tide.dev", path)?;
            assert!(!app.enabled(&root)?);
            assert_eq!(root.query_info()?.sub_keys, 0);
            let (js, _) = root.create_subkey(r"Software\Classes\.js")?;
            js.set_value("", &"Previous.Editor")?;
            app.set(&root, true)?;
            assert!(app.enabled(&root)?);
            assert!(!dev.enabled(&root)?);
            let types = format!(r"{}\FileAssociations", app.capabilities());
            for extension in [".js", ".java", ".bat"] {
                let id: String = root.open_subkey(&types)?.get_value(extension)?;
                assert_eq!(id, app.prog_id);
            }
            assert_eq!(js.get_value::<String, _>("")?, "Previous.Editor");
            assert_eq!(js.query_info()?.sub_keys, 0);
            assert!(optional(root.open_subkey(r"Software\Classes\.bat"))?.is_none());

            // A nonempty child blocks removal. The registration must survive the failure.
            let blocker = format!(r"{types}\Other");
            root.create_subkey(&blocker)?;
            assert!(app.set(&root, false).is_err());
            assert!(app.enabled(&root)?);
            root.delete_subkey(&blocker)?;
            app.set(&root, false)?;
            assert!(!app.enabled(&root)?);
            assert!(optional(root.open_subkey(&types))?.is_none());
            assert_eq!(js.get_value::<String, _>("")?, "Previous.Editor");
            let command =
                root.open_subkey(r"Software\Classes\com.aitify.tide.Editor\shell\open\command")?;
            assert_eq!(
                command.get_value::<String, _>("")?,
                r#""C:\Apps & Tools\Tide\tide.exe" "%1""#
            );

            let apps =
                root.open_subkey_with_flags(REGISTERED, winreg::enums::KEY_READ | KEY_SET_VALUE)?;
            apps.set_value("Tide", &"Other.Capabilities")?;
            assert!(app.set(&root, true).is_err());
            assert!(app.set(&root, false).is_err());
            assert_eq!(apps.get_value::<String, _>("Tide")?, "Other.Capabilities");
            Ok(())
        }
    }
}
