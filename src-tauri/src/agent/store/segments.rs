//! Large transcripts use an atomic index and immutable, chat-local message batches.
//! Callers hold the document lock through reads, publication and reclamation.
use super::*;
use sha2::{Digest, Sha256};
use std::io::{BufRead, BufReader, Read};

#[derive(Serialize, Deserialize, Default)]
pub(super) struct Index {
    pub header: AgentChatRecord,
    batches: Vec<Batch>,
}

#[derive(Serialize, Deserialize)]
struct Batch {
    hash: String,
    ids: Vec<Option<String>>,
    sizes: Vec<usize>,
    question: Option<usize>,
    plan: Option<usize>,
}

fn invalid() -> AppError {
    AppError::c("agent.invalidChat")
}

fn encode<T: Serialize + ?Sized>(value: &T) -> AppResult<Vec<u8>> {
    serde_json::to_vec(value)
        .map_err(|e| AppError::p("config.serializeFailed", [("error", e.to_string())]))
}

fn directory(path: &Path) -> AppResult<PathBuf> {
    let dir = path.with_extension("parts");
    if !dir.symlink_metadata()?.file_type().is_dir() {
        return Err(invalid());
    }
    Ok(dir)
}

impl Batch {
    fn read(&self, path: &Path) -> AppResult<Vec<Value>> {
        let file = directory(path)?.join(&self.hash);
        let meta = file.symlink_metadata()?;
        if !meta.file_type().is_file() || meta.len() > MAX_CHAT_BYTES as u64 {
            return Err(invalid());
        }
        let bytes = std::fs::read(file)?;
        if format!("{:x}", Sha256::digest(&bytes)) != self.hash {
            return Err(invalid());
        }
        let messages: Vec<Value> = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
        if !messages
            .iter()
            .map(message_id)
            .eq(self.ids.iter().map(Option::as_deref))
        {
            return Err(invalid());
        }
        Ok(messages)
    }
}

impl Index {
    // The array envelope is deliberately incompatible with legacy object readers: an older
    // client must reject the record instead of overwriting it with an empty transcript.
    pub fn read(path: &Path) -> AppResult<Option<Self>> {
        let file = match std::fs::File::open(path) {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e.into()),
        };
        let mut reader = BufReader::new(file);
        Self::from_reader(&mut reader)
    }

    pub fn from_reader(reader: &mut BufReader<std::fs::File>) -> AppResult<Option<Self>> {
        if reader.fill_buf()?.first() != Some(&b'[') {
            return Ok(None);
        }
        let mut bytes = Vec::new();
        reader
            .take(MAX_CHAT_BYTES as u64 + 1)
            .read_to_end(&mut bytes)?;
        if bytes.len() > MAX_CHAT_BYTES {
            return Err(invalid());
        }
        let [index]: [Self; 1] = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
        for b in &index.batches {
            if b.hash.len() != 64
                || !b.hash.bytes().all(|c| c.is_ascii_hexdigit())
                || b.ids.is_empty()
                || b.ids.len() != b.sizes.len()
                || b.sizes.iter().any(|&n| n == 0 || n > MAX_CHAT_BYTES)
                || b.question
                    .into_iter()
                    .chain(b.plan)
                    .any(|i| i >= b.ids.len())
            {
                return Err(invalid());
            }
        }
        Ok(Some(index))
    }

    pub fn count(&self) -> usize {
        self.batches.iter().map(|b| b.ids.len()).sum()
    }

    pub fn visit(
        &self,
        path: &Path,
        mut visit: impl FnMut(Vec<Value>) -> AppResult<()>,
    ) -> AppResult<()> {
        for batch in &self.batches {
            visit(batch.read(path)?)?;
        }
        Ok(())
    }

    pub fn page(
        &self,
        path: &Path,
        before: Option<&str>,
        after: Option<&str>,
        limit: usize,
    ) -> AppResult<AgentChatPage> {
        if before.is_some() && after.is_some() {
            return Err(AppError::c("agent.invalidId"));
        }
        let total = self.count();
        let cursor = match before.or(after) {
            Some(id) => self
                .batches
                .iter()
                .flat_map(|b| &b.ids)
                .position(|v| v.as_deref() == Some(id))
                .ok_or_else(|| AppError::c("agent.invalidId"))?,
            None => total,
        };
        let limit = if limit == 0 {
            DEFAULT_PAGE_LIMIT
        } else {
            limit.min(MAX_PAGE_LIMIT)
        };
        let mut start = if after.is_some() {
            cursor + 1
        } else {
            cursor.saturating_sub(limit)
        };
        let mut end = if after.is_some() {
            (start + limit).min(total)
        } else {
            cursor
        };
        let mut sizes: Vec<_> = self
            .batches
            .iter()
            .flat_map(|b| b.sizes.iter().copied())
            .skip(start)
            .take(end - start)
            .collect();
        if after.is_none() {
            sizes.reverse();
        }
        let mut bytes = 2;
        for (i, size) in sizes.into_iter().enumerate() {
            bytes += size + usize::from(i > 0);
            if i > 0 && bytes > RECENT_TEXT_BUDGET {
                if after.is_some() {
                    end = start + i;
                } else {
                    start = end - i;
                }
                break;
            }
        }
        let mut offset = 0;
        let mut messages = Vec::new();
        for batch in &self.batches {
            if offset >= end {
                break;
            }
            if offset + batch.ids.len() > start {
                messages.extend(
                    batch
                        .read(path)?
                        .into_iter()
                        .take(end - offset)
                        .skip(start.saturating_sub(offset)),
                );
            }
            offset += batch.ids.len();
        }
        let question = self
            .batches
            .iter()
            .find_map(|b| b.question.map(|i| &b.ids[i]));
        let plan = self.batches.iter().find_map(|b| b.plan.map(|i| &b.ids[i]));
        Ok(AgentChatPage {
            header: self.header.clone(),
            messages,
            total,
            has_earlier: start > 0,
            has_later: end < total,
            has_pending_question: question.is_some(),
            has_unhandled_plan_action: plan.is_some(),
            pending_message_id: question.or(plan).cloned().flatten(),
        })
    }

    pub fn append(&mut self, path: &Path, messages: &[Value]) -> AppResult<()> {
        let mut start = 0;
        while start < messages.len() {
            let mut sizes = Vec::new();
            let mut bytes = 2;
            for message in &messages[start..] {
                let size = encode(message)?.len();
                if size + 2 > MAX_CHAT_BYTES {
                    return Err(AppError::c("agent.messageTooLargeToSave"));
                }
                bytes += size + usize::from(!sizes.is_empty());
                if !sizes.is_empty() && bytes > RECENT_TEXT_BUDGET {
                    break;
                }
                sizes.push(size);
            }
            let group = &messages[start..start + sizes.len()];
            let data = encode(group)?;
            let hash = format!("{:x}", Sha256::digest(&data));
            let dir = path.with_extension("parts");
            if !dir.exists() {
                std::fs::create_dir(&dir)?;
            }
            let file = directory(path)?.join(&hash);
            // An append after a full batch can leave its contents unchanged.
            let reusable = file
                .symlink_metadata()
                .is_ok_and(|m| m.file_type().is_file() && m.len() == data.len() as u64);
            if !reusable || std::fs::read(&file)? != data {
                paths::write_atomic(&file, &data)?;
            }
            self.batches.push(Batch {
                hash,
                sizes,
                ids: group
                    .iter()
                    .map(|m| message_id(m).map(str::to_owned))
                    .collect(),
                question: group
                    .iter()
                    .position(|m| find_pending_question(std::slice::from_ref(m))),
                plan: group
                    .iter()
                    .position(|m| find_unhandled_plan_action(std::slice::from_ref(m))),
            });
            start += group.len();
        }
        Ok(())
    }

    pub fn publish(&self, path: &Path) -> AppResult<()> {
        let bytes = encode(&[self])?;
        if bytes.len() > MAX_CHAT_BYTES {
            return Err(AppError::c("agent.chatTooLarge"));
        }
        paths::write_atomic(path, &bytes)?;
        self.cleanup(path);
        Ok(())
    }

    pub fn cleanup(&self, path: &Path) {
        let Ok(dir) = directory(path) else { return };
        let Ok(entries) = std::fs::read_dir(&dir) else {
            return;
        };
        let keep: HashSet<_> = self.batches.iter().map(|b| b.hash.as_str()).collect();
        for entry in entries.flatten() {
            let name = entry.file_name();
            let Some(hash) = name.to_str() else { continue };
            if hash.len() == 64
                && hash.bytes().all(|c| c.is_ascii_hexdigit())
                && !keep.contains(hash)
            {
                let _ = std::fs::remove_file(entry.path());
            }
        }
        if keep.is_empty() {
            let _ = std::fs::remove_dir(dir);
        }
    }

    pub fn apply(mut self, path: &Path, patch: AgentChatPatch) -> AppResult<Option<AgentChatPage>> {
        let removed: HashSet<_> = patch
            .remove_message_ids
            .iter()
            .map(String::as_str)
            .collect();
        let mut owners = HashMap::new();
        for (i, batch) in self.batches.iter().enumerate() {
            for id in batch.ids.iter().flatten() {
                if !removed.contains(id.as_str()) {
                    owners.insert(id.as_str(), i);
                }
            }
        }
        if patch
            .required_message_ids
            .iter()
            .any(|id| !owners.contains_key(id.as_str()))
        {
            return Ok(None);
        }
        let last = self.batches.len().saturating_sub(1);
        let mut updates = HashMap::<usize, Vec<Value>>::new();
        for message in patch.upserts {
            if let Some(id) = message_id(&message) {
                let index = owners.get(id).copied().unwrap_or(last);
                updates.entry(index).or_default().push(message);
            }
        }
        self.header.extend(
            patch
                .header
                .into_iter()
                .filter(|(key, _)| key != "messages"),
        );
        let mut next = Self {
            header: self.header,
            ..Self::default()
        };
        for (i, batch) in self.batches.into_iter().enumerate() {
            if !updates.contains_key(&i)
                && !batch
                    .ids
                    .iter()
                    .flatten()
                    .any(|id| removed.contains(id.as_str()))
            {
                next.batches.push(batch);
                continue;
            }
            let doc = ChatDocument {
                messages: batch.read(path)?,
                ..ChatDocument::default()
            };
            let delta = AgentChatPatch {
                header: AgentChatRecord::new(),
                required_message_ids: Vec::new(),
                upserts: updates.remove(&i).unwrap_or_default(),
                remove_message_ids: patch.remove_message_ids.clone(),
            };
            let changed = apply_document(doc, delta).ok_or_else(invalid)?;
            next.append(path, &changed.messages)?;
        }
        if let Some(new) = updates.remove(&0) {
            let delta = AgentChatPatch {
                header: AgentChatRecord::new(),
                required_message_ids: Vec::new(),
                upserts: new,
                remove_message_ids: Vec::new(),
            };
            let changed = apply_document(ChatDocument::default(), delta).ok_or_else(invalid)?;
            next.append(path, &changed.messages)?;
        }
        let page = next.page(path, None, None, 0)?;
        next.publish(path)?;
        Ok(Some(page))
    }
}
