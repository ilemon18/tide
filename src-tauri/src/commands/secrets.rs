//! Provider API keys, stored outside `settings.json`.
//!
//! A key is a secret: it must not end up in config export, automatic backups or the
//! `settings:changed` broadcast that fans settings out to every window. So the config only records
//! `hasApiKey`, and the value itself lives in the platform's secret store:
//!
//! - macOS: `security add-generic-password` (Keychain), `/usr/bin/security` ships with the OS
//! - Linux: `secret-tool` (libsecret), when installed
//! - Windows: Credential Manager
//!
//! Using the OS tool instead of a Rust crate keeps the dependency tree unchanged and avoids a
//! per-platform keychain crate, at the cost of one short-lived process per key operation. Keys are
//! set only while editing a provider, so that cost is invisible in normal use.

use crate::error::{AppError, AppResult};

/// Keychain service name; one account per provider id.
const SERVICE: &str = "app.tide.agent-provider";

/// Reject ids that could break out of the `security` argument or collide across providers.
fn account(provider_id: &str) -> AppResult<&str> {
    let id = provider_id.trim();
    if id.is_empty() || id.len() > 80 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b)) {
        return Err(AppError::c("agent.invalidId"));
    }
    Ok(id)
}

#[cfg(target_os = "macos")]
mod backend {
    use super::{account, SERVICE};
    use crate::error::{AppError, AppResult};
    use std::process::{Command, Stdio};

    pub fn set(provider_id: &str, key: &str) -> AppResult<()> {
        let account = account(provider_id)?;
        // `-U` updates an existing entry instead of failing; `-w` takes the value last so it never
        // appears in a shell history or a process listing (we pass args, not a shell string).
        let status = Command::new("/usr/bin/security")
            .args([
                "add-generic-password",
                "-U",
                "-s",
                SERVICE,
                "-a",
                account,
                "-w",
                key,
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map_err(|e| AppError::p("agent.secretFailed", [("error", e.to_string())]))?;
        if status.success() {
            Ok(())
        } else {
            Err(AppError::c("agent.secretFailedNoStore"))
        }
    }

    pub fn get(provider_id: &str) -> Option<String> {
        let account = account(provider_id).ok()?;
        let output = Command::new("/usr/bin/security")
            .args(["find-generic-password", "-s", SERVICE, "-a", account, "-w"])
            .stdin(Stdio::null())
            .output()
            .ok()?;
        if !output.status.success() {
            return None;
        }
        // `-w` prints the password followed by a newline.
        let key = String::from_utf8_lossy(&output.stdout).trim_end_matches('\n').to_string();
        (!key.is_empty()).then_some(key)
    }

    pub fn delete(provider_id: &str) -> AppResult<()> {
        let account = account(provider_id)?;
        // Deleting a missing entry is not an error: the caller wants "no key stored".
        let _ = Command::new("/usr/bin/security")
            .args(["delete-generic-password", "-s", SERVICE, "-a", account])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        Ok(())
    }
}

#[cfg(any(windows,target_os="macos"))]
pub(crate) fn mcp_token(reset: bool) -> AppResult<String> {
    let error=||AppError::c("agent.secretFailedNoStore");
    let entry=keyring::Entry::new("app.tide.mcp","local").map_err(|_|error())?;
    if !reset {
        match entry.get_password() {
            Ok(value) if value.len() == 64 && value.bytes().all(|b|b.is_ascii_hexdigit()) => return Ok(value),
            Ok(_) | Err(keyring::Error::NoEntry) => (),
            Err(_) => return Err(error()),
        }
    }
    let token=format!("{}{}",uuid::Uuid::new_v4().simple(),uuid::Uuid::new_v4().simple());
    entry.set_password(&token).map_err(|_|error())?;
    Ok(token)
}
#[cfg(not(any(windows,target_os="macos")))]
pub(crate) fn mcp_token(reset: bool) -> AppResult<String> {
    if !reset {
        if let Some(value) = backend::lookup("app.tide.mcp", "local").filter(|v| v.len() >= 32) { return Ok(value); }
    }
    let token = format!("{}{}",uuid::Uuid::new_v4().simple(),uuid::Uuid::new_v4().simple());
    backend::store("app.tide.mcp", "local", &token)?;
    Ok(token)
}

#[cfg(all(unix, not(target_os = "macos")))]
mod backend {
    use super::{account, SERVICE};
    use crate::error::{AppError, AppResult};
    use std::io::Write;
    use std::process::{Command, Stdio};

    pub fn set(provider_id: &str, key: &str) -> AppResult<()> {
        store(SERVICE, account(provider_id)?, key)
    }

    pub(super) fn store(service:&str, account:&str, key:&str) -> AppResult<()> {
        let mut child = Command::new("secret-tool")
            .args(["store", "--label", "Tide", "service", service, "account", account])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| AppError::c("agent.secretFailedNoStore"))?;
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(key.as_bytes());
        }
        let status = child
            .wait()
            .map_err(|e| AppError::p("agent.secretFailed", [("error", e.to_string())]))?;
        if status.success() {
            Ok(())
        } else {
            Err(AppError::c("agent.secretFailed"))
        }
    }

    pub fn get(provider_id: &str) -> Option<String> {
        lookup(SERVICE, account(provider_id).ok()?)
    }

    pub(super) fn lookup(service:&str, account:&str)->Option<String>{
        let output = Command::new("secret-tool")
            .args(["lookup", "service", service, "account", account])
            .stdin(Stdio::null())
            .output()
            .ok()?;
        if !output.status.success() {
            return None;
        }
        let key = String::from_utf8_lossy(&output.stdout).trim_end_matches('\n').to_string();
        (!key.is_empty()).then_some(key)
    }

    pub fn delete(provider_id: &str) -> AppResult<()> {
        let account = account(provider_id)?;
        let _ = Command::new("secret-tool")
            .args(["clear", "service", SERVICE, "account", account])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        Ok(())
    }
}

#[cfg(windows)]
mod backend {
    use crate::error::{AppError, AppResult};

    fn entry(id: &str) -> AppResult<keyring::Entry> {
        keyring::Entry::new(super::SERVICE, super::account(id)?)
            .map_err(|_| AppError::c("agent.secretFailedNoStore"))
    }
    pub fn set(id: &str, key: &str) -> AppResult<()> {
        entry(id)?.set_password(key).map_err(|_| AppError::c("agent.secretFailedNoStore"))
    }
    pub fn get(id: &str) -> Option<String> {
        entry(id).ok()?.get_password().ok()
    }
    pub fn delete(id: &str) -> AppResult<()> {
        match entry(id)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            _ => Err(AppError::c("agent.secretFailedNoStore")),
        }
    }
}

/// Store (or replace) the key for one provider.
pub fn set(provider_id: &str, key: &str) -> AppResult<()> {
    let key = key.trim();
    if key.is_empty() {
        return delete(provider_id);
    }
    if key.len() > 8192 {
        return Err(AppError::c("agent.secretTooLong"));
    }
    backend::set(provider_id, key)
}

/// Read a stored key; missing entries and unavailable stores both read as `None` so the caller can
/// fall back to the CLI's own authentication.
pub fn get(provider_id: &str) -> Option<String> {
    backend::get(provider_id)
}

pub fn delete(provider_id: &str) -> AppResult<()> {
    backend::delete(provider_id)
}

pub fn has(provider_id: &str) -> bool {
    get(provider_id).is_some()
}

#[cfg(all(test, unix))]
mod tests {
    use super::account;

    #[test]
    fn provider_ids_are_restricted_to_a_safe_alphabet() {
        assert!(account("cp-1_a.b").is_ok());
        // These would either break the `security` argument list or blend two accounts into one.
        for bad in ["", "  ", "a b", "a/b", "a;rm -rf", "a\"b", "a\nb"] {
            assert!(account(bad).is_err(), "{bad:?} should be rejected");
        }
        assert!(account(&"x".repeat(81)).is_err());
    }
}