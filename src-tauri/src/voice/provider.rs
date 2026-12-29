use crate::{
    commands::{
        secrets,
        theme::{read_settings, Settings},
    },
    error::{AppError, AppResult},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Service {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub has_api_key: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Voice {
    pub show_button: bool,
    pub provider_id: String,
    pub service: Service,
    pub model: String,
    pub protocol: String,
    pub language: String,
    pub text_mode: String,
}
impl Default for Voice {
    fn default() -> Self {
        Self {
            show_button: false,
            provider_id: String::new(),
            service: Service::default(),
            model: String::new(),
            protocol: "auto".into(),
            language: "auto".into(),
            text_mode: "punctuation".into(),
        }
    }
}
pub fn deserialize<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Voice, D::Error> {
    let value = serde_json::Value::deserialize(d)?;
    Ok(serde_json::from_value(value).unwrap_or_default())
}
#[derive(PartialEq, Clone)]
pub struct Target {
    pub voice: Voice,
    pub base: String,
    pub protocol: String,
    pub keyed: bool,
}
fn invalid() -> AppError {
    AppError::c("voice.config")
}
pub fn resolve(settings: Settings) -> AppResult<Target> {
    let v = settings.agent_voice;
    if !v.show_button {
        return Err(invalid());
    }
    let (base, keyed) = if v.provider_id.is_empty() {
        if v.service.id.is_empty() {
            return Err(invalid());
        }
        (v.service.base_url.clone(), v.service.has_api_key)
    } else {
        let p = settings
            .custom_providers
            .into_iter()
            .find(|p| p.id == v.provider_id && p.enabled)
            .ok_or_else(invalid)?;
        if p.models
            .iter()
            .any(|m| m.id == v.model && m.enabled == Some(false))
        {
            return Err(invalid());
        }
        (p.base_url, p.has_api_key)
    };
    let base = base.trim().trim_end_matches('/').to_owned();
    let url = reqwest::Url::parse(&base).map_err(|_| invalid())?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if base.len() > 2048
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || !(url.scheme() == "https" || local && url.scheme() == "http")
        || v.model.trim().is_empty()
        || v.model.len() > 200
        || v.language.len() > 16
        || !v
            .language
            .bytes()
            .all(|b| b.is_ascii_alphabetic() || b == b'-')
    {
        return Err(invalid());
    }
    let protocol = match v.protocol.as_str() {
        "auto" => match v.model.as_str() {
            "gpt-6.3-astra" => "responses",
            "gpt-transcribe" | "gpt-4o-transcribe" | "gpt-4o-mini-transcribe" | "whisper-1" => {
                "transcriptions"
            }
            _ => return Err(invalid()),
        },
        p @ ("transcriptions" | "responses" | "chat") => p,
        _ => return Err(invalid()),
    }
    .to_owned();
    Ok(Target {
        voice: v,
        base,
        protocol,
        keyed,
    })
}
impl Target {
    pub fn current(&self, app: &tauri::AppHandle) -> AppResult<()> {
        if resolve(read_settings(app))? != *self {
            return Err(invalid());
        }
        Ok(())
    }
    #[cfg(any(windows, target_os = "macos"))]
    fn entry(&self) -> AppResult<keyring::Entry> {
        let hash = Sha256::digest(format!("{}\0{}", self.voice.service.id, self.base).as_bytes());
        keyring::Entry::new("app.tide.voice", &format!("{hash:x}"))
            .map_err(|_| AppError::c("agent.secretFailedNoStore"))
    }
    pub fn save(&self, key: &str) -> AppResult<()> {
        if !self.voice.provider_id.is_empty() || key.len() > 4096 {
            return Err(invalid());
        }
        #[cfg(any(windows, target_os = "macos"))]
        {
            let e = self.entry()?;
            let result = if key.is_empty() {
                e.delete_credential()
            } else {
                e.set_password(key)
            };
            return match result {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                _ => Err(AppError::c("agent.secretFailedNoStore")),
            };
        }
        #[cfg(not(any(windows, target_os = "macos")))]
        Err(invalid())
    }
    pub fn key(&self) -> AppResult<Option<String>> {
        if !self.keyed {
            return Ok(None);
        }
        let mut key = if self.voice.provider_id.is_empty() {
            None
        } else {
            secrets::get(&self.voice.provider_id)
        };
        #[cfg(any(windows, target_os = "macos"))]
        if self.voice.provider_id.is_empty() {
            key = self.entry()?.get_password().ok()
        }
        key.map(Some).ok_or_else(|| AppError::c("voice.auth"))
    }
}

#[test]
fn require_explicit_protocol_and_safe_endpoint() {
    let mut s = Settings::default();
    s.agent_voice.service.id = "local".into();
    s.agent_voice.service.base_url = "http://127.0.0.1:8000/v1".into();
    s.agent_voice.model = "gpt-unknown".into();
    s.agent_voice.protocol = "chat".into();
    assert!(resolve(s.clone()).is_err());
    s.agent_voice.show_button = true;
    assert_eq!(resolve(s.clone()).unwrap().protocol, "chat");
    s.agent_voice.protocol = "auto".into();
    assert!(resolve(s.clone()).is_err());
    s.agent_voice.protocol = "chat".into();
    for url in [
        "http://example.org",
        "https://user:key@example.org",
        "https://example.org/?secret=x",
    ] {
        s.agent_voice.service.base_url = url.into();
        assert!(resolve(s.clone()).is_err());
    }
}
