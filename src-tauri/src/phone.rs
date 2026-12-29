//! The sound of a WhatsApp call on this computer. The other side always gets sound in time: from the microphone, or silence while it is
//! muted, missing, or taken by something else. So a call goes on without a microphone, and uses one again as soon as it is there.

use crate::loopback;
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::mpsc;
use whatsapp::{Ends, PIECE, Sound};

const STEP: Duration = Duration::from_millis(60);
/// Sound older than this is dropped, so that no delay builds up.
const BEHIND: usize = PIECE * 4;
/// How long after its last sound a microphone counts as gone.
const LOST: Duration = Duration::from_millis(1500);

// Changing either endpoint leaves the remote call, mute state and the other stream alone.
use std::sync::LazyLock;
use tokio::sync::watch;

static INPUT: LazyLock<watch::Sender<String>> = LazyLock::new(|| watch::channel(String::new()).0);
static OUTPUT: LazyLock<watch::Sender<String>> = LazyLock::new(|| watch::channel(String::new()).0);

#[tauri::command]
pub fn phone_devices(input: String, output: String) -> Result<(), String> {
    if input.starts_with("output:") { return Err("Select a microphone for WhatsApp.".into()); }
    for (route, id) in [(&*INPUT, input), (&*OUTPUT, output)] {
        route.send_if_modified(|old| {
            if *old == id { return false; }
            *old = id;
            true
        });
    }
    Ok(())
}

pub struct Phone {
    pub muted: Arc<AtomicBool>,
    stop: Arc<AtomicBool>,
}

impl Drop for Phone {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

/// `tell` hears whether there is a microphone and a speaker, each time that changes, and how loud both sides are.
pub fn open(quiet: bool, tell: impl Fn(Value) + Send + Clone + 'static) -> (Phone, Ends) {
    let (muted, stop) = (Arc::new(AtomicBool::new(false)), Arc::new(AtomicBool::new(false)));
    let (to_them, microphone) = async_channel::bounded::<Sound>(4);
    let (speaker, from_them) = async_channel::bounded::<Sound>(16);
    if !quiet {
        std::thread::spawn({
            let (muted, stop, tell) = (muted.clone(), stop.clone(), tell.clone());
            move || speak(&to_them, &muted, &stop, &tell)
        });
        std::thread::spawn({
            let stop = stop.clone();
            move || listen(&from_them, &stop, &tell)
        });
    }
    (Phone { muted, stop }, Ends { microphone, speaker })
}

fn loudness(sound: &[i16]) -> f64 {
    (sound.iter().map(|x| (f64::from(*x) / 32768.0).powi(2)).sum::<f64>() / sound.len().max(1) as f64).sqrt()
}

/// The next piece for the other side, always complete: what is missing is silence.
fn piece(waiting: &mut VecDeque<i16>, muted: bool) -> Sound {
    if muted {
        // Input callbacks may have queued more than one frame during a mute.
        waiting.clear();
        return vec![0; PIECE];
    }
    if waiting.len() > BEHIND {
        waiting.drain(..waiting.len() - PIECE * 2);
    }
    let mut out: Sound = waiting.drain(..PIECE.min(waiting.len())).collect();
    out.resize(PIECE, 0);
    out
}

fn speak(out: &async_channel::Sender<Sound>, muted: &AtomicBool, stop: &AtomicBool, tell: &impl Fn(Value)) {
    let mut waiting = VecDeque::new();
    let mut input = INPUT.subscribe();
    let (mut heard, mut troubles) = open_microphone(input.borrow_and_update().clone());
    let (mut last, mut tried) = (None::<Instant>, Instant::now());
    let (mut there, mut told) = (None, Instant::now());
    let mut due = Instant::now();
    while !stop.load(Ordering::Relaxed) && !out.is_closed() {
        while let Ok(part) = heard.try_recv() {
            waiting.extend(part.chunks_exact(2).map(|x| i16::from_le_bytes([x[0], x[1]])));
            last = Some(Instant::now());
        }
        let broken = troubles.try_recv().is_ok();
        let mut alive = last.is_some_and(|at| at.elapsed() < LOST);
        let changed = input.has_changed().unwrap_or(false);
        if changed || ((broken || !alive) && tried.elapsed() > Duration::from_secs(2)) {
            waiting.clear();
            last = None;
            alive = false;
            if changed { there = None; }
            (heard, troubles) = open_microphone(input.borrow_and_update().clone());
            tried = Instant::now();
        }
        if there != Some(alive) && (alive || tried.elapsed() > LOST || there.is_some()) {
            there = Some(alive);
            tell(json!({ "news": "line-sound", "microphone": alive }));
        }
        let quiet = muted.load(Ordering::Relaxed);
        let next = piece(&mut waiting, quiet);
        if told.elapsed() > Duration::from_millis(200) {
            told = Instant::now();
            tell(json!({ "news": "line-sound", "level": loudness(&next) }));
        }
        let _ = out.try_send(next);
        due += STEP;
        match due.checked_duration_since(Instant::now()) {
            Some(left) => std::thread::sleep(left),
            // The computer slept or was very busy.
            None => due = Instant::now(),
        }
    }
}

fn open_microphone(input: String) -> (mpsc::UnboundedReceiver<Vec<u8>>, mpsc::UnboundedReceiver<&'static str>) {
    let (sound, heard) = mpsc::unbounded_channel();
    let (trouble, troubles) = mpsc::unbounded_channel();
    loopback::record(sound, trouble, input);
    (heard, troubles)
}

/// 16 kHz mono as the rate of the device, with straight lines between the samples.
struct Stretch {
    waiting: VecDeque<i16>,
    at: f64,
    step: f64,
    now: f32,
    next: f32,
    /// Playing starts once a little has gathered, so that small delays on the way are not heard.
    gathering: bool,
}

impl Stretch {
    fn new(rate: u32) -> Self {
        Stretch { waiting: VecDeque::new(), at: 1.0, step: f64::from(loopback::RATE) / f64::from(rate), now: 0.0, next: 0.0, gathering: true }
    }

    fn add(&mut self, sound: &[i16]) {
        self.waiting.extend(sound);
        if self.waiting.len() > PIECE * 8 {
            self.waiting.drain(..self.waiting.len() - PIECE * 3);
        }
        if self.waiting.len() >= PIECE * 2 {
            self.gathering = false;
        }
    }

    fn sample(&mut self) -> f32 {
        self.at += self.step;
        while self.at >= 1.0 {
            self.at -= 1.0;
            self.now = self.next;
            self.next = if self.gathering { 0.0 } else { self.waiting.pop_front().map_or(0.0, |x| f32::from(x) / 32768.0) };
            if self.waiting.is_empty() {
                self.gathering = true;
            }
        }
        self.now + (self.next - self.now) * self.at as f32
    }
}

#[cfg(windows)]
fn listen(from: &async_channel::Receiver<Sound>, stop: &AtomicBool, tell: &impl Fn(Value)) {
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
    let mut there = None;
    let mut route = OUTPUT.subscribe();
    while !stop.load(Ordering::Relaxed) && !from.is_closed() {
        let broken = Arc::new(AtomicBool::new(false));
        let id = route.borrow_and_update().clone();
        let device = loopback::device(&id, true);
        let name = |d: &cpal::Device| d.id().ok();
        let shared = Arc::new(Mutex::new(Stretch::new(48_000)));
        let stream = device.as_ref().and_then(|device| {
            let config = device.default_output_config().ok()?;
            *shared.lock().unwrap() = Stretch::new(config.sample_rate());
            let channels = usize::from(config.channels()).max(1);
            let (from, flag) = (shared.clone(), broken.clone());
            let failed = move |error: cpal::Error| {
                if matches!(error.kind(), cpal::ErrorKind::DeviceNotAvailable | cpal::ErrorKind::StreamInvalidated) {
                    flag.store(true, Ordering::Relaxed);
                }
            };
            let stream = match config.sample_format() {
                cpal::SampleFormat::F32 => device.build_output_stream(config.config(), move |data: &mut [f32], _: &_| { let mut s = from.lock().unwrap(); for frame in data.chunks_mut(channels) { frame.fill(s.sample()); } }, failed, None),
                cpal::SampleFormat::I16 => device.build_output_stream(config.config(), move |data: &mut [i16], _: &_| { let mut s = from.lock().unwrap(); for frame in data.chunks_mut(channels) { frame.fill((s.sample() * 32767.0) as i16); } }, failed, None),
                cpal::SampleFormat::I32 => device.build_output_stream(config.config(), move |data: &mut [i32], _: &_| { let mut s = from.lock().unwrap(); for frame in data.chunks_mut(channels) { frame.fill((f64::from(s.sample()) * 2_147_483_647.0) as i32); } }, failed, None),
                _ => return None,
            }
            .ok()?;
            stream.play().ok()?;
            Some(stream)
        });
        if there != Some(stream.is_some()) {
            there = Some(stream.is_some());
            tell(json!({ "news": "line-sound", "speaker": stream.is_some() }));
        }
        let mut looked = Instant::now();
        while !stop.load(Ordering::Relaxed) && !from.is_closed() && !broken.load(Ordering::Relaxed) && !route.has_changed().unwrap_or(false) {
            while let Ok(sound) = from.try_recv() {
                shared.lock().unwrap().add(&sound);
            }
            std::thread::sleep(Duration::from_millis(10));
            // The user plugged in a headset: the call moves there.
            if looked.elapsed() > Duration::from_secs(2) {
                looked = Instant::now();
                if stream.is_none() || (id.is_empty() && cpal::default_host().default_output_device().as_ref().and_then(name) != device.as_ref().and_then(name)) {
                    break;
                }
            }
        }
    }
}

#[cfg(not(windows))]
fn listen(_: &async_channel::Receiver<Sound>, _: &AtomicBool, _: &impl Fn(Value)) {
    let _ = (Stretch::new, Stretch::add, Stretch::sample);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn changing_one_endpoint_leaves_the_other_alone() {
        let mut mic = INPUT.subscribe();
        let mut speaker = OUTPUT.subscribe();
        phone_devices("test-mic".into(), String::new()).unwrap();
        assert_eq!(&*mic.borrow_and_update(), "test-mic");
        assert!(!speaker.has_changed().unwrap());
        phone_devices("test-mic".into(), "test-headphones".into()).unwrap();
        assert!(!mic.has_changed().unwrap());
        assert_eq!(&*speaker.borrow_and_update(), "test-headphones");
        assert!(phone_devices("output:test-headphones".into(), String::new()).is_err());
        assert!(!mic.has_changed().unwrap() && !speaker.has_changed().unwrap());
        phone_devices(String::new(), String::new()).unwrap();
        assert!(mic.has_changed().unwrap() && speaker.has_changed().unwrap());
    }

    #[test]
    fn a_call_always_gets_whole_pieces() {
        let mut waiting = VecDeque::from(vec![7; 100]);
        let short = piece(&mut waiting, false);
        assert_eq!((short.len(), short[99], short[100]), (PIECE, 7, 0));
        // Without a microphone there is silence, not an end.
        assert_eq!(piece(&mut waiting, false), vec![0; PIECE]);
        waiting.extend(vec![7; PIECE * 3]);
        assert_eq!(piece(&mut waiting, true), vec![0; PIECE]);
        assert_eq!(piece(&mut waiting, false), vec![0; PIECE]);
        // What was said while muted is not sent later.
        assert!(waiting.is_empty());
        waiting.extend(vec![1; PIECE * 9]);
        piece(&mut waiting, false);
        assert!(waiting.len() <= PIECE);
    }

    #[test]
    fn their_voice_fits_the_speaker() {
        let mut s = Stretch::new(48_000);
        assert_eq!(s.sample(), 0.0);
        s.add(&[16_384; PIECE * 3]);
        let out: Vec<f32> = (0..3 * PIECE * 3).map(|_| s.sample()).collect();
        assert!(out[100..out.len() - 100].iter().all(|x| (x - 0.5).abs() < 0.01), "{:?}", &out[..5]);
        // And silence once it stops.
        assert!((0..100).map(|_| s.sample()).last().unwrap().abs() < 0.01);
    }
}
