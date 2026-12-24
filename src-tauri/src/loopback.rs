//! Suara yang sedang diputar komputer ini, misalnya peserta lain di Google Meet, sebagai PCM 16-bit mono 16 kHz.

use tokio::sync::mpsc::UnboundedSender;

pub const RATE: u32 = 16_000;

/// Menyatukan kanal dan menurunkan laju cuplikan dengan merata-ratakannya, cukup untuk ucapan.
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

/// Menangkap sampai penerimanya ditutup. Perangkat suara yang diganti di tengah jalan diikuti.
#[cfg(windows)]
pub fn capture(out: UnboundedSender<Vec<u8>>) {
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::Duration;

    // Alirannya tidak boleh berpindah utas, jadi seluruh hidupnya ada di utas ini.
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
                // Membaca dari perangkat keluaran berarti mendengar yang sedang diputarnya.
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
                // Pengguna memasang headset: yang didengar harus ikut pindah.
                if ticks % 8 == 0 && cpal::default_host().default_output_device().as_ref().and_then(name) != device.as_ref().and_then(name) {
                    break;
                }
            }
        }
    });
}

#[cfg(not(windows))]
pub fn capture(_: UnboundedSender<Vec<u8>>) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stereo_becomes_mono_at_the_right_rate() {
        for (channels, rate) in [(2, 48_000), (1, 44_100), (6, 96_000), (2, 8_000)] {
            let mut squeeze = Squeeze::new(channels, rate);
            let frames = rate as usize;
            let data: Vec<f32> = (0..frames * usize::from(channels)).map(|i| if i % usize::from(channels) == 0 { 0.5 * f32::from(channels) } else { 0.0 }).collect();
            // Potongannya tidak harus berisi jumlah yang bulat.
            let step = 480 * usize::from(channels);
            let out: Vec<u8> = data.chunks(step).flat_map(|part| squeeze.feed(part.iter().copied())).collect();
            assert!((out.len() as i64 / 2 - 16_000).abs() < 3, "{channels} {rate}: {}", out.len() / 2);
            let middle = i16::from_le_bytes([out[4000], out[4001]]);
            assert!(rate < RATE || (middle - 16383).abs() < 40, "{middle}");
        }
    }

    /// Hanya dijalankan dengan sengaja, sambil memutar nada 17 kHz atau suara lain. Tidak ada yang disimpan atau dikirim.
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
        println!("{} cuplikan", all.len() / 2);
        assert!(all.len() > 32_000);
    }
}
