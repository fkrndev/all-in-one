//! The sound this computer is playing, such as the others in a Google Meet call, as 16-bit mono PCM at 16 kHz.

use tokio::sync::mpsc::UnboundedSender;

pub const RATE: u32 = 16_000;

/// Joins the channels and lowers the sample rate by averaging, which is enough for speech.
pub struct Squeeze {
    channels: usize,
    step: f64,
    due: f64,
    sum: f64,
    count: u32,
}

impl Squeeze {
    pub fn new(channels: u16, rate: u32) -> Self {
        let step = f64::from(rate) / f64::from(RATE);
        Squeeze { channels: usize::from(channels).max(1), step, due: step, sum: 0.0, count: 0 }
    }

    pub fn feed(&mut self, data: impl Iterator<Item = f32>) -> Vec<u8> {
        let mut out = Vec::new();
        let (mut frame, mut n) = (0.0, 0);
        for sample in data {
            frame += f64::from(sample);
            n += 1;
            if n < self.channels {
                continue;
            }
            self.sum += frame / self.channels as f64;
            self.count += 1;
            (frame, n) = (0.0, 0);
            self.due -= 1.0;
            while self.due <= 0.0 {
                let value = if self.count > 0 { self.sum / f64::from(self.count) } else { 0.0 };
                out.extend_from_slice(&((value.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes());
                (self.sum, self.count) = (0.0, 0);
                self.due += self.step;
            }
        }
        out
    }
}

/// Captures until the receiver is closed. It follows when the sound device changes midway.
#[cfg(windows)]
pub fn capture(out: UnboundedSender<Vec<u8>>) {
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::Duration;

    // The stream must not move between threads, so its whole life is on this one.
    std::thread::spawn(move || {
        while !out.is_closed() {
            let broken = Arc::new(AtomicBool::new(false));
            let device = cpal::default_host().default_output_device();
            let name = |d: &cpal::Device| d.id().ok();
            let stream = device.as_ref().and_then(|device| {
                let config = device.default_output_config().ok()?;
                let mut squeeze = Squeeze::new(config.channels(), config.sample_rate());
                let (out, flag) = (out.clone(), broken.clone());
                let failed = move |_| flag.store(true, Ordering::Relaxed);
                // Reading from an output device means hearing what it plays.
                let stream = match config.sample_format() {
                    cpal::SampleFormat::F32 => device.build_input_stream(config.config(), move |data: &[f32], _: &_| drop(out.send(squeeze.feed(data.iter().copied()))), failed, None),
                    cpal::SampleFormat::I16 => device.build_input_stream(config.config(), move |data: &[i16], _: &_| drop(out.send(squeeze.feed(data.iter().map(|s| f32::from(*s) / 32768.0)))), failed, None),
                    cpal::SampleFormat::I32 => device.build_input_stream(config.config(), move |data: &[i32], _: &_| drop(out.send(squeeze.feed(data.iter().map(|s| *s as f32 / 2_147_483_648.0)))), failed, None),
                    _ => return None,
                }
                .ok()?;
                stream.play().ok()?;
                Some(stream)
            });
            let mut ticks = 0;
            while !out.is_closed() && !broken.load(Ordering::Relaxed) {
                std::thread::sleep(Duration::from_millis(250));
                ticks += 1;
                if stream.is_none() && ticks > 8 {
                    break;
                }
                // The user plugged in a headset: listening has to move there too.
                if ticks % 8 == 0 && cpal::default_host().default_output_device().as_ref().and_then(name) != device.as_ref().and_then(name) {
                    break;
                }
            }
        }
    });
}

#[cfg(not(windows))]
pub fn capture(_: UnboundedSender<Vec<u8>>) {}

/// Stable Windows endpoint IDs distinguish devices even when their labels match.
/// A missing explicit choice must never switch to a different microphone.
#[cfg(windows)]
pub fn device(id: &str, output: bool) -> Option<cpal::Device> {
    use cpal::traits::{DeviceTrait, HostTrait};
    let host = cpal::default_host();
    if id.is_empty() {
        return if output { host.default_output_device() } else { host.default_input_device() };
    }
    let selected = |d: &cpal::Device| d.id().is_ok_and(|key| key.to_string() == id);
    if output { host.output_devices().ok()?.find(selected) } else { host.input_devices().ok()?.find(selected) }
}

#[tauri::command]
pub async fn audio_devices() -> Result<serde_json::Value, String> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(|| {
        use cpal::traits::{DeviceTrait, HostTrait};
        use serde_json::json;
        let host = cpal::default_host();
        let describe = |d: cpal::Device| Some(json!({ "id": d.id().ok()?.to_string(), "name": d.description().ok()?.name() }));
        let inputs = host.input_devices().map_err(|e| e.to_string())?.filter_map(describe).collect::<Vec<_>>();
        let outputs = host.output_devices().map_err(|e| e.to_string())?.filter_map(describe).collect::<Vec<_>>();
        Ok(json!({ "inputs": inputs, "outputs": outputs }))
    }).await.map_err(|e| e.to_string())?;
    #[cfg(not(windows))]
    Ok(serde_json::json!({ "inputs": [], "outputs": [] }))
}

/// Why a device could not be opened. That Windows forbids it is only said when it does.
#[cfg(windows)]
fn why(error: cpal::Error) -> &'static str {
    match error.kind() {
        _ if crate::dictation::microphone_blocked() => "not-allowed",
        cpal::ErrorKind::PermissionDenied => "not-allowed",
        cpal::ErrorKind::DeviceBusy => "in-use",
        cpal::ErrorKind::DeviceNotAvailable => "audio-capture",
        _ => "no-start",
    }
}

/// A plain ID selects an input. Dictation may explicitly request the playback
/// of one output device. The default input and default output have empty IDs.
pub fn record(out: UnboundedSender<Vec<u8>>, trouble: UnboundedSender<&'static str>, source: String) {
    // For tests: a recording at the pace of speech, 16-bit mono at 16 kHz.
    if let Some(path) = std::env::var_os("AIO_SPOKEN") {
        std::thread::spawn(move || {
            let sound = std::fs::read(path).unwrap_or_default();
            let quiet = vec![0; 3200];
            for part in sound.get(44..).unwrap_or_default().chunks(3200).map(<[u8]>::to_vec).chain(std::iter::repeat(quiet)) {
                if out.send(part).is_err() {
                    return;
                }
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
        });
        return;
    }
    #[cfg(windows)]
    std::thread::spawn(move || {
        use cpal::traits::{DeviceTrait, StreamTrait};
        let playback = source.strip_prefix("output:");
        let open = || {
            let device = device(playback.unwrap_or(&source), playback.is_some()).ok_or("audio-capture")?;
            let config = if playback.is_some() { device.default_output_config() } else { device.default_input_config() }.map_err(why)?;
            let mut squeeze = Squeeze::new(config.channels(), config.sample_rate());
            let (out, lost) = (out.clone(), trouble.clone());
            // Pulled out while it was listening.
            let failed = move |error: cpal::Error| {
                // A short hiccup is no reason to stop.
                if matches!(error.kind(), cpal::ErrorKind::DeviceNotAvailable | cpal::ErrorKind::StreamInvalidated) {
                    let _ = lost.send("audio-capture");
                }
            };
            let stream = match config.sample_format() {
                cpal::SampleFormat::F32 => device.build_input_stream(config.config(), move |data: &[f32], _: &_| drop(out.send(squeeze.feed(data.iter().copied()))), failed, None),
                cpal::SampleFormat::I16 => device.build_input_stream(config.config(), move |data: &[i16], _: &_| drop(out.send(squeeze.feed(data.iter().map(|s| f32::from(*s) / 32768.0)))), failed, None),
                cpal::SampleFormat::I32 => device.build_input_stream(config.config(), move |data: &[i32], _: &_| drop(out.send(squeeze.feed(data.iter().map(|s| *s as f32 / 2_147_483_648.0)))), failed, None),
                _ => return Err("no-start"),
            }
            .map_err(why)?;
            stream.play().map_err(why)?;
            Ok(stream)
        };
        // A headset that is just connecting, or a program that is letting go of the microphone, needs a moment.
        let mut tries = 0;
        let _stream = loop {
            match open() {
                Ok(stream) => break stream,
                Err(_) if tries < 4 && !out.is_closed() && !crate::dictation::microphone_blocked() => {
                    tries += 1;
                    std::thread::sleep(std::time::Duration::from_millis(350));
                }
                Err(reason) => {
                    let _ = trouble.send(reason);
                    return;
                }
            }
        };
        // A silent playback device may send no callbacks until a sound starts.
        if playback.is_some() { let _ = out.send(vec![0; 320]); }
        while !out.is_closed() {
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    });
    #[cfg(not(windows))]
    let _ = trouble.send("audio-capture");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stereo_becomes_mono_at_the_right_rate() {
        for (channels, rate) in [(2, 48_000), (1, 44_100), (6, 96_000), (2, 8_000)] {
            let mut squeeze = Squeeze::new(channels, rate);
            let frames = rate as usize;
            let data: Vec<f32> = (0..frames * usize::from(channels)).map(|i| if i % usize::from(channels) == 0 { 0.5 * f32::from(channels) } else { 0.0 }).collect();
            // The pieces do not have to hold a whole number of frames.
            let step = 480 * usize::from(channels);
            let out: Vec<u8> = data.chunks(step).flat_map(|part| squeeze.feed(part.iter().copied())).collect();
            assert!((out.len() as i64 / 2 - 16_000).abs() < 3, "{channels} {rate}: {}", out.len() / 2);
            let middle = i16::from_le_bytes([out[4000], out[4001]]);
            assert!(rate < RATE || (middle - 16383).abs() < 40, "{middle}");
        }
    }

    /// Only run on purpose: what each microphone offers, and why it cannot be opened. Nothing is recorded, as no stream is started.
    #[cfg(windows)]
    #[test]
    #[ignore]
    fn tells_about_microphones() {
        use cpal::traits::{DeviceTrait, HostTrait};
        let host = cpal::default_host();
        println!("default: {:?}", host.default_input_device().and_then(|d| d.id().ok()));
        for d in host.input_devices().unwrap() {
            println!("- {:?} {:?}", d.description().map(|x| x.name().to_owned()), d.id());
            match d.default_input_config() {
                Err(e) => println!("  config: {e:?}"),
                Ok(c) => {
                    println!("  {:?} {} Hz {} ch", c.sample_format(), c.sample_rate(), c.channels());
                    let made = match c.sample_format() {
                        cpal::SampleFormat::F32 => d.build_input_stream(c.config(), |_: &[f32], _: &_| (), |_| (), None).map(drop),
                        cpal::SampleFormat::I16 => d.build_input_stream(c.config(), |_: &[i16], _: &_| (), |_| (), None).map(drop),
                        cpal::SampleFormat::I32 => d.build_input_stream(c.config(), |_: &[i32], _: &_| (), |_| (), None).map(drop),
                        other => { println!("  format not handled: {other:?}"); continue }
                    };
                    println!("  open: {made:?}");
                }
            }
        }
    }

    /// Only run on purpose, while a 17 kHz tone or another sound is playing. Nothing is stored or sent.
    #[cfg(windows)]
    #[test]
    #[ignore]
    fn hears_what_is_playing() {
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        capture(tx);
        std::thread::sleep(std::time::Duration::from_secs(4));
        let mut all = Vec::new();
        while let Ok(part) = rx.try_recv() {
            all.extend(part);
        }
        println!("{} samples", all.len() / 2);
        assert!(all.len() > 32_000);
    }
}
