//! Isolated repositories only; never writes the user's global configuration.
use std::{
    io::Write,
    path::PathBuf,
    sync::atomic::{AtomicU64, Ordering},
};
static NEXT: AtomicU64 = AtomicU64::new(0);
pub struct TestRepo {
    pub root: PathBuf,
}
impl TestRepo {
    pub fn new() -> Self {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!(
            "tide-git-extension-{}-{stamp}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&root).unwrap();
        let repo = Self {
            root: crate::paths::canon(&root).unwrap(),
        };
        // Skip the hook samples from the default template; fixtures never run hooks.
        repo.git(&["init", "-q", "-b", "main", "--template="]);
        // Write the local settings once instead of spawning seven `git config` processes per fixture.
        let config = "\n[user]\n\tname = Tide tests\n\temail = tests@example.invalid\n\
            [core]\n\tautocrlf = false\n\tignorecase = false\n\thooksPath = .git/no-hooks\n\
            [commit]\n\tgpgsign = false\n[tag]\n\tgpgsign = false\n";
        std::fs::OpenOptions::new()
            .append(true)
            .open(repo.root.join(".git/config"))
            .and_then(|mut file| file.write_all(config.as_bytes()))
            .unwrap();
        repo
    }
    pub fn path(&self) -> &str {
        self.root.to_str().unwrap()
    }
    pub fn git(&self, args: &[&str]) -> String {
        let (ok, text) = super::git::run_text(self.path(), args).unwrap();
        assert!(ok, "git {args:?}: {text}");
        text
    }
    pub fn write(&self, name: &str, data: &str) {
        std::fs::write(self.root.join(name), data).unwrap();
    }
    pub fn commit(&self, message: &str) -> String {
        self.git(&["add", "-A"]);
        self.git(&["commit", "-qm", message]);
        self.head_sha()
    }
    fn head_sha(&self) -> String {
        let git_dir = self.root.join(".git");
        if let Ok(head) = std::fs::read_to_string(git_dir.join("HEAD")) {
            let head = head.trim();
            if let Some(reference) = head.strip_prefix("ref: ") {
                if let Ok(sha) = std::fs::read_to_string(git_dir.join(reference)) {
                    return sha.trim().to_string();
                }
            } else if head.len() == 40 || head.len() == 64 {
                return head.to_string();
            }
        }
        self.git(&["rev-parse", "HEAD"]).trim().into()
    }
}
impl Drop for TestRepo {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}
