use crate::error::{AppError, AppResult};
use std::sync::atomic::{AtomicU8, Ordering};
use std::time::{Duration, Instant};
use tauri::{Emitter, WebviewWindow};

const RATE: u32 = 16000;
const MAX: usize = RATE as usize * 300 * 2 + 44;
struct Encoder {
    bytes: Vec<u8>,
    phase: u32,
    sum: f32,
    count: u32,
    peak: f32,
    heard: bool,
}
impl Encoder {
    fn new() -> Self {
        let mut bytes = Vec::with_capacity(MAX);
        bytes.resize(44, 0);
        Self {
            bytes,
            phase: 0,
            sum: 0.,
            count: 0,
            peak: 0.,
            heard: false,
        }
    }
    fn push(&mut self, sample: f32, rate: u32) {
        self.sum += sample;
        self.count += 1;
        self.phase += RATE;
        if self.phase < rate {
            return;
        }
        let s = (self.sum / self.count as f32).clamp(-1., 1.);
        self.sum = 0.;
        self.count = 0;
        self.peak = self.peak.max(s.abs());
        self.heard |= s.abs() > 0.001;
        while self.phase >= rate && self.bytes.len() < MAX {
            self.phase -= rate;
            self.bytes
                .extend_from_slice(&((s * 32767.) as i16).to_le_bytes());
        }
    }
    fn preview(&self, offset: &mut usize) -> Option<Vec<u8>> {
        let pcm = &self.bytes[*offset..];
        if pcm.len() < RATE as usize * 2 * 4 {
            return None;
        }
        *offset = self.bytes.len();
        if !pcm.chunks_exact(2).any(|b| i16::from_le_bytes([b[0], b[1]]).unsigned_abs() > 32) {
            return None;
        }
        let mut wav = vec![0; 44];
        wav.extend_from_slice(pcm);
        Self::header(&mut wav);
        Some(wav)
    }
    fn finish(mut self) -> AppResult<Vec<u8>> {
        let n = self.bytes.len() as u32 - 44;
        if n < RATE {
            return Err(AppError::c("voice.short"));
        }
        if !self.heard {
            return Err(AppError::c("voice.silent"));
        }
        Self::header(&mut self.bytes);
        Ok(self.bytes)
    }
    fn header(b: &mut [u8]) {
        let n = b.len() as u32 - 44;
        b[..4].copy_from_slice(b"RIFF");
        b[8..16].copy_from_slice(b"WAVEfmt ");
        b[36..40].copy_from_slice(b"data");
        for (at, val) in [
            (4, n + 36),
            (16, 16),
            (20, 65537),
            (24, RATE),
            (28, RATE * 2),
            (32, 1048578),
            (40, n),
        ] {
            b[at..at + 4].copy_from_slice(&val.to_le_bytes())
        }
    }
}
fn interrupted() -> AppError {
    AppError::c("voice.interrupted")
}
fn device() -> AppError {
    AppError::c("voice.device")
}
#[cfg(any(target_os = "macos", windows))]
pub fn record(
    window: WebviewWindow,
    id: String,
    signal: std::sync::Arc<AtomicU8>,
    previews: Option<tokio::sync::mpsc::Sender<Vec<u8>>>,
) -> AppResult<Vec<u8>> {
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
    use std::sync::{atomic::AtomicBool, mpsc, Arc};
    let dev = cpal::default_host()
        .default_input_device()
        .ok_or_else(|| AppError::c("voice.missing"))?;
    let config = dev.default_input_config().map_err(|_| device())?;
    let rate = config.sample_rate().0;
    let channels = config.channels() as usize;
    if channels == 0 || !(8000..=384000).contains(&rate) {
        return Err(interrupted());
    }
    let (tx, rx) = mpsc::sync_channel(16);
    let failed = Arc::new(AtomicBool::new(false));
    let overflow = failed.clone();
    let error = failed.clone();
    macro_rules! input {
        ($t:ty) => {
            dev.build_input_stream(
                &config.clone().into(),
                move |data: &[$t], _| {
                    if data.len() > 262144
                        || tx
                            .try_send(
                                data.iter()
                                    .map(|s| cpal::Sample::to_sample::<f32>(*s))
                                    .collect::<Vec<_>>(),
                            )
                            .is_err()
                    {
                        overflow.store(true, Ordering::Release)
                    }
                },
                move |_| error.store(true, Ordering::Release),
                None,
            )
        };
    }
    let stream = match config.sample_format() {
        cpal::SampleFormat::F32 => input!(f32),
        cpal::SampleFormat::I16 => input!(i16),
        cpal::SampleFormat::I32 => input!(i32),
        cpal::SampleFormat::U16 => input!(u16),
        _ => return Err(interrupted()),
    }
    .map_err(|_| device())?;
    if signal.load(Ordering::Acquire) != 0 {
        return Err(device());
    }
    stream.play().map_err(|_| device())?;
    let mut enc = Encoder::new();
    let start = Instant::now();
    let mut offset = 44;
    let mut last = start;
    let mut received = start;
    loop {
        if failed.load(Ordering::Acquire) || received.elapsed() > Duration::from_secs(3) {
            return Err(interrupted());
        }
        match signal.load(Ordering::Acquire) {
            2 => return Err(device()),
            1 => break,
            _ => {}
        }
        if let Ok(data) = rx.recv_timeout(Duration::from_millis(30)) {
            received = Instant::now();
            for frame in data.chunks_exact(channels) {
                enc.push(frame.iter().sum::<f32>() / channels as f32, rate);
                if enc.bytes.len() == MAX {
                    break;
                }
            }
        }
        if last.elapsed() >= Duration::from_millis(100) {
            last = Instant::now();
            if !window.is_focused().unwrap_or(false) || !window.is_visible().unwrap_or(false) {
                return Err(AppError::c("voice.focusLost"));
            }
            if let Some(tx) = &previews {
                if let Some(wav) = enc.preview(&mut offset) {
                    // A slow preview must never block capture or queue unbounded audio.
                    let _ = tx.try_send(wav);
                }
            }
            let progress = serde_json::json!({
                "id": id, "ms": start.elapsed().as_millis() as u64, "level": enc.peak
            });
            window
                .emit_to(window.label(), "voice:progress", progress)
                .map_err(|_| interrupted())?;
            enc.peak = 0.;
        }
        if start.elapsed().as_secs() >= 300 || enc.bytes.len() == MAX {
            break;
        }
    }
    drop(stream);
    enc.finish()
}
#[cfg(not(any(target_os = "macos", windows)))]
pub fn record(
    _: WebviewWindow,
    _: String,
    _: std::sync::Arc<AtomicU8>,
    _: Option<tokio::sync::mpsc::Sender<Vec<u8>>>,
) -> AppResult<Vec<u8>> {
    Err(device())
}
#[test]
fn mono_resample() {
    let mut e = Encoder::new();
    for _ in 0..44100 {
        e.push(0.25, 44100)
    }
    let b = e.finish().unwrap();
    assert_eq!(b.len(), 32044);
    assert_eq!(&b[8..12], b"WAVE");
    assert!(Encoder::new().finish().is_err());
}

#[test]
fn preview_skips_silence_and_preserves_full_recording() {
    let mut enc = Encoder::new();
    let mut offset = 44;
    for sample in [0., 0.25] {
        for _ in 0..RATE * 4 {
            enc.push(sample, RATE);
        }
        let part = enc.preview(&mut offset);
        if sample == 0. {
            assert!(part.is_none());
        } else {
            let wav = part.unwrap();
            assert_eq!(&wav[8..12], b"WAVE");
            assert_eq!(wav.len(), 44 + 8 * RATE as usize);
        }
        assert!(enc.preview(&mut offset).is_none());
    }
    assert_eq!(enc.finish().unwrap().len(), 44 + 16 * RATE as usize);
}
