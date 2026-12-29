use super::*;
use crate::commands::fs;
use sha2::{Digest, Sha256};
use std::{io::Write, path::Path};

pub(super) fn read(app: &AppHandle, root: String, name: &str, args: &Value) -> AppResult<Value> {
    let state = app.state::<AppState>();
    let rel = args["path"].as_str().unwrap_or_default().to_owned();
    let limit = args["limit"].as_u64().unwrap_or(100).min(300) as usize;
    let offset = args["offset"].as_u64().unwrap_or(0) as usize;
    match name {
        "list_directory" => {
            let page = fs::read_dir(state, root, rel, offset, limit)?;
            let next = page.has_more.then_some(offset + page.entries.len());
            let entries = page
                .entries
                .into_iter()
                .filter(|e| !e.is_symlink && !e.hidden && protocol::public_name(&e.path))
                .collect::<Vec<_>>();
            Ok(json!({"entries":entries,"next":next,"truncated":page.truncated}))
        }
        "find_files" => {
            let page = fs::list_files(state, root, 50000)?;
            let q = args["query"].as_str().unwrap_or("").to_lowercase();
            let mut files = page
                .files
                .into_iter()
                .filter(|p| protocol::public_name(p) && p.to_lowercase().contains(&q))
                .skip(offset)
                .take(limit + 1)
                .collect::<Vec<_>>();
            let next = (files.len() > limit).then_some(offset + limit);
            files.truncate(limit);
            Ok(json!({"files":files,"next":next,"truncated":page.truncated}))
        }
        _ => {
            let f = fs::read_text_file(state, root, rel)?;
            if f.binary {
                return Err(AppError::c("io.permissionDenied"));
            }
            let line = args["line"].as_u64().unwrap_or(1) as usize;
            let text = f.content.replace("\r\n", "\n").replace('\r', "\n");
            let version = format!("{:x}", Sha256::digest(text.as_bytes()));
            let total = text.split('\n').count();
            let content = text
                .split('\n')
                .skip(line - 1)
                .take(limit)
                .collect::<Vec<_>>()
                .join("\n");
            Ok(
                json!({"source":"disk","version":version,"content":content,"line":line,"total":total,"truncated":total>=line+limit}),
            )
        }
    }
}

// Publish a fully flushed sibling without replacing a file created by another process.
pub(super) fn create(root: &str, args: &Value) -> AppResult<Value> {
    let rel = args["path"].as_str().unwrap_or_default();
    let target = crate::state::resolve_in_root(Path::new(root), rel)?;
    let dir = target
        .parent()
        .ok_or_else(|| AppError::c("io.permissionDenied"))?;
    let temp = dir.join(format!(".tide-{}.tmp", uuid::Uuid::new_v4()));
    let mut out = std::fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&temp)?;
    let result = (|| {
        out.write_all(args["content"].as_str().unwrap_or_default().as_bytes())?;
        out.sync_all()?;
        drop(out);
        std::fs::hard_link(&temp, &target)
    })();
    let _ = std::fs::remove_file(temp);
    result?;
    Ok(json!({"path":rel}))
}
